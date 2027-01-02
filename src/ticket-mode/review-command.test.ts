import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { createFakeReviewer } from "../plugins/fakes/reviewer.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { resolveProviders } from "./providers/providers.ts";
import { activateForReview, reviewerToStart, reviewOnDemand } from "./review-command.ts";
import type { PortOptions } from "./review-command.types.ts";
import type { ReviewerPort, ReviewState } from "./reviewer-port/reviewer-port.ts";
import { noReviewerMemory } from "./reviewer-port/reviewer-port.ts";
import { keptOriginOf } from "./reviewer-port/reviewer-port/clone-repositories.ts";
import { parseTicketSettings } from "./settings/settings-parse.ts";

const URL = "https://github.com/a11ign/control/pull/119";
const HEAD = "3aeaba9bd".padEnd(40, "0");

/**
 * A port that records what it was asked, and answers as told.
 * @param answer what the port's start answers
 * @param options how the port answers a live check
 * @param options.live whether a reviewer is already live for the head
 */
const port = (answer: Awaited<ReturnType<ReviewerPort["start"]>>, { live = false }: PortOptions = {}) => {
  const calls: string[] = [];
  const fakePort: ReviewerPort = {
    live: async ({ pr, head }) => { calls.push(`live ${pr}@${head}`); return live; },
    start: async ({ pr, head }) => { calls.push(`start ${pr}@${head}`); return answer; },
    close: async () => ({ state: "gone" }), retire: async () => ({ retired: true, report: null }), listedPulls: async () => [],
    settled: async () => "working", verdictFileOf: () => null, repostVerdict: async () => ({ posted: true }), reprompt: async () => ({ prompted: true }),
  };
  return { fakePort, calls };
};

/**
 * The pull request as `readState` reads it at the head `HEAD`, with `reviews` on it.
 * @param reviews the reviews on the pull request
 */
const stateAt = (reviews: ReviewState["reviews"] = []) => ({ head: HEAD, reviews, settled: true, trust: "INSIDE", view: {} }) as unknown as ReviewState;

/**
 * The reviewer's review on `head`, as GitHub lists it.
 * @param state the review's state, as GitHub words it
 * @param commit the commit the review is on
 */
const reviewOn = (state: string, commit: string) => ({ author: "a11ign-reviewer", state, commit, at: 1 });

/**
 * The arguments `reviewOnDemand` takes with nothing remembered and nothing recorded, reading `state`.
 * @param state the pull request's state as it is read, or null when it cannot be read
 * @param extra the arguments that differ from the default
 */
const asked = (state: ReviewState | null, extra: Partial<Parameters<typeof reviewOnDemand>[0]> = {}) => ({ url: URL, port: port({ label: "reviewer-control-119" }).fakePort,
  readState: () => state, started: new Set<string>(), record: () => {}, ...extra });

test("starts the reviewer at the pull request's current head, names the seat it started, and records it for the pool", async () => {
  const { fakePort, calls } = port({ label: "reviewer-control-119" });
  const recorded: string[][] = [];
  const answer = await reviewOnDemand({ url: URL, port: fakePort, readState: () => stateAt(), started: new Set(), record: (label, key, { head }) => { recorded.push([label, key, head]); } });
  assert.equal(answer.code, 0);
  assert.match(answer.out, /started reviewer-control-119 for .*pull\/119 at 3aeaba9b/);
  assert.deepEqual(calls, [`live ${URL}@${HEAD}`, `start ${URL}@${HEAD}`]);
  assert.deepEqual(recorded, [["reviewer-control-119", `${URL}@${HEAD}`, HEAD]], "the start is recorded for the pool, with its seat and head");
});

test("A11-235: a start is recorded with its look: the time of the start and the pull request body it saw, so the pool can tell when the body changes", async () => {
  const { fakePort } = port({ label: "reviewer-control-119" });
  const looks: unknown[] = [];
  const withBody = { ...stateAt(), view: { body: "Closes A11-1\n" } } as unknown as ReviewState;
  await reviewOnDemand({ url: URL, port: fakePort, readState: () => withBody, started: new Set(), now: () => 1234, record: (_label, _key, { look }) => { looks.push(look); } });
  assert.deepEqual(looks, [{ at: 1234, body: "Closes A11-1\n", seat: "reviewer-control-119" }], "HEY-341: and the seat, so the review is counted once the seat is given up");
  const bare: unknown[] = [];
  await reviewOnDemand({ url: URL, port: fakePort, readState: () => stateAt(), started: new Set(), now: () => 5, record: (_label, _key, { look }) => { bare.push(look); } });
  assert.deepEqual(bare, [{ at: 5, body: "", seat: "reviewer-control-119" }], "a host that gives no body has an empty one; a start with no brief has no decisions on its look, so none are compared (A11-250)");
});

test("a --head given is the head reviewed, and its posted review is what is checked at that head", async () => {
  const { fakePort, calls } = port({ label: "reviewer-control-119" });
  const answer = await reviewOnDemand({ url: URL, head: "abc1234", port: fakePort, readState: () => stateAt([reviewOn("APPROVED", "abc1234")]), started: new Set(), record: () => {} });
  assert.equal(answer.code, 0);
  assert.match(answer.out, /already reviewed at abc1234/);
  assert.deepEqual(calls, [], "a head with a posted review starts nothing");
});

test("a head given that has no review is started at that head", async () => {
  const { fakePort, calls } = port({ label: "reviewer-control-119" });
  await reviewOnDemand(asked(stateAt(), { port: fakePort, head: "abc1234" }));
  assert.deepEqual(calls, [`live ${URL}@abc1234`, `start ${URL}@abc1234`]);
});

test("a reviewer already live for that head is not started twice", async () => {
  const { fakePort, calls } = port({ label: "never" }, { live: true });
  const answer = await reviewOnDemand(asked(stateAt(), { port: fakePort }));
  assert.equal(answer.code, 0);
  assert.match(answer.out, /already working/);
  assert.deepEqual(calls, [`live ${URL}@${HEAD}`]);
});

test("a head the pool already started a reviewer for is not started again, even when no reviewer is listed now", async () => {
  const { fakePort, calls } = port({ label: "never" });
  const answer = await reviewOnDemand(asked(stateAt(), { port: fakePort, started: new Set([`${URL}@${HEAD}`]) }));
  assert.equal(answer.code, 0);
  assert.match(answer.out, /already started for .* at 3aeaba9b, so none is started again/);
  assert.deepEqual(calls, [`live ${URL}@${HEAD}`], "the start is not asked for");
});

async function assertPostedReviewSaid(state: string, word: string): Promise<void> {
  const { fakePort, calls } = port({ label: "never" });
  const reviewed = stateAt([reviewOn(state, HEAD)]);
  const answer = await reviewOnDemand(asked(reviewed, { port: fakePort }));
  assert.equal(answer.code, 0);
  assert.match(answer.out, new RegExp(`already reviewed at 3aeaba9b: ${word}`));
  assert.deepEqual(calls, []);
}

test("a head with a posted approval or requested changes says which, and starts nothing", async () => {
  for (const [state, word] of [["APPROVED", "approved"], ["CHANGES_REQUESTED", "changes requested"]]) await assertPostedReviewSaid(state, word);
});

test("a head that changed after requested changes is not reviewed yet, so it is started", async () => {
  const { fakePort, calls } = port({ label: "reviewer-control-119" });
  const changed = stateAt([reviewOn("CHANGES_REQUESTED", "68bd2e8d00000000000000000000000000000000")]);
  await reviewOnDemand(asked(changed, { port: fakePort }));
  assert.deepEqual(calls, [`live ${URL}@${HEAD}`, `start ${URL}@${HEAD}`], "the new head is started");
});

test("the port's refusal is passed on with a non-zero code, and nothing is recorded: an outside author, checks not settled, a moved head", async () => {
  const { fakePort } = port({ refusal: "no reviewer for x: its checks at y have not settled green" });
  const answer = await reviewOnDemand({ url: URL, port: fakePort, readState: () => stateAt(), started: new Set(), record: () => { throw new Error("nothing is recorded"); } });
  assert.equal(answer.code, 1);
  assert.match(answer.out, /have not settled green/);
});

test("an address that is not a pull request is refused before anything is asked, and an unreadable one has no head", async () => {
  const { fakePort, calls } = port({ label: "never" });
  const notPull = await reviewOnDemand(asked(stateAt(), { port: fakePort, url: "a11ign/control#119" }));
  assert.equal(notPull.code, 2);
  const unreadable = await reviewOnDemand(asked(null, { port: fakePort }));
  assert.equal(unreadable.code, 1);
  assert.deepEqual(calls, []);
});

const providersOf = (reviewer: Record<string, unknown> | undefined) => resolveProviders({ tickets: reviewer === undefined ? {} : { providers: { reviewer } } });

test("A11-161: ticket:review with no reviewer plugin enabled starts nothing and refuses by name: install for none, enable for one that is switched off", async () => {
  const none = await reviewerToStart({ reviewer: () => null }, providersOf(undefined), defaultCatalog());
  assert.deepEqual(none, { refusal: "ticket:review: this machine has no reviewer, so none is started: run `atomaut plugin install atomic`" });
  const disabled = await reviewerToStart({ reviewer: () => null }, providersOf({ provider: "atomic", enabled: false }), defaultCatalog());
  assert.deepEqual(disabled, { refusal: "ticket:review: this machine has no reviewer, so none is started: run `atomaut plugin enable atomic`" });
});

test("A11-161: ticket:review loads the enabled reviewer and starts it, and a reviewer that cannot start on this host is refused with the reason it gives", async () => {
  const fake = createFakeReviewer();
  const chosen = await reviewerToStart({ reviewer: () => fake }, providersOf({ provider: "atomic" }), defaultCatalog());
  assert.ok("reviewer" in chosen && chosen.reviewer === fake);
  assert.equal(fake.refusal(), null, "it was loaded: refusal() answers only after load()");
  const refusing = createFakeReviewer("/.agent-org/project.json: the declaration cannot be read");
  assert.deepEqual(await reviewerToStart({ reviewer: () => refusing }, providersOf({ provider: "atomic" }), defaultCatalog()),
    { refusal: "ticket:review: the reviewer does not load on this host: /.agent-org/project.json: the declaration cannot be read" });
  assert.deepEqual(refusing.started, [], "nothing is started");
});

test("A11-175: ticket:review starts a reviewer past a red unrequired check: the state names it, and nothing is refused for it", async () => {
  const { fakePort, calls } = port({ label: "reviewer-control-119" });
  const state = { ...stateAt(), unrequiredRed: ["checks (cross-repo)"] } as ReviewState;
  const answer = await reviewOnDemand(asked(state, { port: fakePort }));
  assert.equal(answer.code, 0, answer.out);
  assert.match(answer.out, /started reviewer-control-119 for .*pull\/119 at 3aeaba9b/);
  assert.deepEqual(calls, [`live ${URL}@${HEAD}`, `start ${URL}@${HEAD}`]);
});

test("HEY-706: ticket:review reads each clone's origin before the reviewer is activated, since it keeps none of its own", async () => {
  const clone = temporaryDirectory("review-origin-");
  const settings = parseTicketSettings({ clones: { "announcement-emulator": clone }, stateDir: temporaryDirectory("review-state-"), tickets: {} });
  const seen: (string | undefined)[] = [];
  const activate = (async () => { seen.push(keptOriginOf(clone)); return { codeHost: () => null }; }) as never;
  await activateForReview(settings, noReviewerMemory(), { activate, originRun: async () => ({ status: 0, stdout: "https://github.com/a11ign/foresay.git\n" }) });
  assert.deepEqual(seen, ["https://github.com/a11ign/foresay.git"]);
});
