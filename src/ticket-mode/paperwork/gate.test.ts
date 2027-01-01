/** HEY-375: the board starts no reviewer for a head whose paperwork is incomplete. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { lineWith, MADE_UP_SECRETS } from "../../monitoring/secrets.test.support.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { loadSignals } from "../board-signals/store.ts";
import { lookAtFollowed } from "../followed-pulls/look.ts";
import { addFollowed, FOLLOWED_FILE, loadFollowed } from "../followed-pulls/store.ts";
import { pathsAsRegion } from "../plan-claims/overlap.ts";
import { stepPathsOf } from "../plan-claims/plan-step-sections.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { bodyDigest } from "../pool-reviewers/body-digest.ts";
import { reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { HandReviewRefusalError } from "../pool-reviewers/pool-review-by-hand/hand-refusal.ts";
import { reviewerWordOn } from "../pool-reviewers/pool-reviewers.ts";
import { reviewNewHeads } from "../pool-reviewers/pool-reviewers/new-head-sweep.ts";
import { isStillBlockedAt } from "../pool-reviewers/reviewer-start-attempts/head-holds.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { recordAsks } from "../review-blocks/ask-worker.ts";
import { syncReviewBlocks, UNMENDED_MS } from "../review-blocks/sweep.ts";
import type { Blocked } from "../reviewer-port/reviewer-memory-file.types.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import type { PaperworkAnswer } from "./command-read.types.ts";
import { FOLLOWED_HOLD_MS } from "./followed-hold.ts";
import { paperworkHold } from "./gate.ts";
import type { MissesOf, PullRun, RecordedKind, ReleaseCase, StderrRestore, StderrWork } from "./gate.types.ts";
import { paperworkHoldsNow } from "./held-now.ts";
import { paperworkOf } from "./misses.ts";
import type { Miss } from "./misses.types.ts";
import { loadSendBacks, reasonOfReview } from "./send-backs.ts";
import type { ReasonCase } from "./send-backs.types.ts";
import { readTold, setDigest } from "./told.ts";

const HEAD = "a".repeat(40);
const START = 100 * 60_000;
const LINE = "Outside-Region: src/a.ts — <reason>";

test("a run's pull request with a miss gets no reviewer, and its worker one round with the whole list", async () => {
  const run = await board();
  const asked = await run.look();
  assert.equal(run.reviewer.started.length, 0);
  assert.equal(asked.length, 1);
  assert.ok(asked[0].includes(`${run.url} is missing 1 piece of paperwork:`) && asked[0].includes(LINE), asked[0]);
  assert.deepEqual(await run.look(), [], "one round, however often the board looks");
  run.reload();
  assert.deepEqual(await run.look(), [], "nor after a restart");
  assert.equal(run.reviewer.started.length, 0);
});

const STEPPED_PLAN = [1, 2, 3].map((step) => `### Step ${step} of 3: part\n\n- \`nbl-ui-netbox:src/step-${step}.ts\`\n`).join("\n")
  + "\n## Paths\n\n- `nbl-ui-netbox:src/step-1.ts`\n- `nbl-ui-netbox:src/step-2.ts`\n- `nbl-ui-netbox:src/step-3.ts`\n";

test("HEY-527: a second push of a step that adds another step's file starts no review and names the file, and the line in the description alone starts it", async () => {
  const changed = ["src/step-2.ts"];
  const run = await board({ missesOf: (body) => steppedMisses(body, changed) });
  run.pull.body = "Partial: step 2 of 3\n\n## After merge\n\nNone — nothing runs";
  assert.deepEqual(await run.look(), []);
  assert.equal(run.reviewer.started.length, 1);
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START, body: "Review\nSend-back: code" }];
  run.pull.head = "b".repeat(40);
  changed.push("src/step-1.ts");
  run.clock.ms += 60_000;
  const asked = await run.look();
  assert.equal(run.reviewer.started.length, 1);
  assert.match(asked.join("\n"), /src\/step-1\.ts is outside the Region \(step 2's paths in the plan\)[\s\S]*Outside-Region: src\/step-1\.ts — <reason>/);
  run.pull.body += "\nOutside-Region: src/step-1.ts — the step needs it";
  await run.look();
  assert.equal(run.reviewer.started.length, 2);
});

/** The real check's misses of a pull request of `body` that changes `changed`, on a ticket planned as {@link STEPPED_PLAN}. */
function steppedMisses(body: string, changed: readonly string[]): readonly Miss[] {
  const ticket = { regionText: present(pathsAsRegion(STEPPED_PLAN), "the region text of the stepped plan"), stepPaths: stepPathsOf(STEPPED_PLAN), afterMerge: [], keywords: DEFAULT_KEYWORDS };
  return paperworkOf({ body, ticket, changed, tree: "nbl-ui-netbox", branch: "b", author: "worker-bot", added: [], root: { rootFiles: new Set(), rootDirs: ["src"] },
    headFiles: new Set(), titles: { base: [], head: [], written: new Map() }, owesAcceptance: false, read: () => "" }).misses;
}

test("an unchanged head and body are read once, and after an edit alone the same head is read again and its reviewer starts", async () => {
  const run = await board();
  await run.look();
  await run.look();
  assert.equal(run.asked.length, 1);
  edit(run);
  await run.look();
  assert.equal(run.asked.length, 2);
  assert.equal(run.reviewer.started.length, 1);
});

const OTHER_RELEASES: readonly ReleaseCase[] = [
  { name: "another release", release: "v0.0.1" },
  { name: "no release, one from before HEY-689", release: undefined },
];

testEach("HEY-689: a head held by", OTHER_RELEASES, async ({ release }) => {
  const run = await board({ missesOf: () => [] });
  const key = `${run.url}@${HEAD}`;
  run.live.ctx.reviewerReposts.set(key, { attempts: 0, blocked: heldBlock(run, release) });
  await run.look();
  assert.equal(run.asked.length, 1, "the same head and description are read again");
  assert.equal(run.reviewer.started.length, 1);
  assert.equal(run.live.ctx.reviewerReposts.get(key)?.blocked, undefined);
});

test("HEY-689: a head a new release still finds incomplete keeps the hold's start, and is read once by it", async () => {
  const run = await board();
  const key = `${run.url}@${HEAD}`;
  await run.look();
  await run.look();
  assert.equal(run.asked.length, 1, "a hold of the same release is read once");
  Object.assign(run.live.ctx, { hook: { ...run.live.ctx.hook, bin: "/tool/versions/v9.9.9/src/bin.ts" } });
  run.clock.ms += 60_000;
  await run.look();
  await run.look();
  assert.equal(run.asked.length, 2);
  const blocked = run.live.ctx.reviewerReposts.get(key)?.blocked;
  assert.deepEqual([blocked?.at, blocked?.release], [START, "v9.9.9"]);
  assert.equal(run.reviewer.started.length, 0);
});

test("HEY-689: a hold of another release stands while the new one cannot read the paperwork, and is lifted once it can", async () => {
  const run = await board({ missesOf: () => [] });
  const key = `${run.url}@${HEAD}`;
  run.live.ctx.reviewerReposts.set(key, { attempts: 0, blocked: heldBlock(run, "v0.0.1") });
  run.facts.broken = true;
  const said = await stderrOf(run.look);
  assert.equal(run.reviewer.started.length, 0);
  assert.equal(run.live.ctx.reviewerReposts.get(key)?.blocked?.at, START);
  assert.match(said, /its paperwork could not be read \(gh is down\), so the hold read before stands/);
  run.facts.broken = false;
  await run.look();
  assert.equal(run.reviewer.started.length, 1);
});

test("HEY-689: a hold of another release no longer blocks its head, and one of this release does", async () => {
  const run = await board();
  await run.look();
  const state = present(await run.host.readReviewState(run.url), "the review state of the run's pull request");
  assert.equal(isStillBlockedAt(run.live.ctx, run.url, state), true);
  run.live.ctx.reviewerReposts.set(`${run.url}@${HEAD}`, { attempts: 0, blocked: heldBlock(run, "v0.0.1") });
  assert.equal(isStillBlockedAt(run.live.ctx, run.url, state), false);
});

/** The block that `release` kept for the head of `run`, read from the description it still has. */
function heldBlock(run: PullRun, release: string | undefined): Blocked {
  const body = bodyDigest(run.pull.body ?? "");
  return { fault: "acceptance", command: "ticket:paperwork", reason: "1 piece of paperwork missing", at: START, misses: ["gone"], body, ...(release !== undefined && { release }) };
}

test("a followed pull request with a miss gets no reviewer and is listed for a person, and starts after the edit without waiting out the retry", async () => {
  const run = await board({ held: false });
  await run.look();
  assert.equal(run.reviewer.started.length, 0);
  run.clock.ms += UNMENDED_MS;
  await run.look();
  const [item] = run.signals();
  assert.ok(item.reason.includes("until its paperwork is complete") && item.reason.includes(LINE), item.reason);
  assert.ok(!item.reason.includes("acceptance"), item.reason);
  assert.match(item.act, /the review starts by itself after the edit/);
  edit(run);
  await run.look();
  assert.equal(run.reviewer.started.length, 1);
});

test("HEY-393: a followed hold is no item just under 5 minutes, one item at 5 minutes counted from the hold's start, and none after the edit", async () => {
  const run = await board({ held: false });
  await run.look();
  const listed = () => present(loadFollowed(run.fixture.settings.stateDir)[0].look, "the look of the first followed hold").state;
  assert.equal(listed(), "held for paperwork: 1 piece missing");
  run.clock.ms += FOLLOWED_HOLD_MS - 1;
  await run.look();
  assert.deepEqual(run.signals(), []);
  run.clock.ms += 1;
  await run.look();
  const items = run.signals();
  assert.deepEqual(items.map(({ kind, since }) => [kind, since]), [["followed-pull", START]]);
  assert.ok(items[0].reason.includes(`gets no reviewer until its paperwork is complete. ${run.url} is missing 1 piece of paperwork:`), items[0].reason);
  assert.match(items[0].act, /^add what the list names; the review starts by itself after the edit, or after the push for a missing file; or follow_pr/);
  assert.equal(listed(), "held for paperwork: 1 piece missing");
  edit(run);
  await run.look();
  assert.deepEqual(run.signals(), []);
});

test("HEY-393: an edit that leaves a miss does not restart the hold's clock", async () => {
  const run = await board({ held: false });
  await run.look();
  run.clock.ms += FOLLOWED_HOLD_MS - 1;
  run.pull.body = "still nothing declared";
  await run.look();
  assert.equal(run.asked.length, 2, "the edited body is read again");
  run.clock.ms += 1;
  await run.look();
  assert.deepEqual(run.signals().map(({ since }) => since), [START]);
});

test("HEY-393: a new head of a followed pull request leaves no hold of the old one", async () => {
  const run = await board({ held: false });
  await run.look();
  run.pull.head = "b".repeat(40);
  run.pull.settled = false;
  run.clock.ms += FOLLOWED_HOLD_MS;
  await run.look();
  assert.deepEqual(paperworkHoldsNow(run.fixture.settings.stateDir), []);
  assert.deepEqual(run.signals(), []);
});

test("HEY-393: a followed hold is listed at once while the follow record cannot be read", async () => {
  const run = await board({ held: false });
  await run.look();
  writeFileSync(join(run.fixture.settings.stateDir, FOLLOWED_FILE), "not json");
  assert.deepEqual(run.signals().map(({ kind }) => kind), ["unread-pull"]);
});

test("HEY-393: a pull request a run holds stays out of needs_attention past 5 minutes", async () => {
  const run = await board();
  await run.look();
  run.clock.ms += FOLLOWED_HOLD_MS;
  await run.look();
  assert.deepEqual(run.signals(), []);
});

test("a review by hand of a head with a miss is refused with the list, with restart as without", async () => {
  const run = await board();
  for (const restart of [false, true]) {
    await assert.rejects(reviewByHand(run.live.ctx, run.url, { restart }), (error: unknown) => error instanceof HandReviewRefusalError && error.status === 409 && error.message.includes(LINE));
  }
  assert.equal(run.reviewer.started.length, 0);
});

test("a re-review of a new head with a miss starts no reviewer", async () => {
  const run = await board();
  edit(run);
  await run.look();
  assert.equal(run.reviewer.started.length, 1);
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START, body: "Review\nSend-back: paperwork" }];
  run.pull.head = "b".repeat(40);
  run.pull.body = "nothing declared";
  run.clock.ms += 60_000;
  await run.look();
  assert.equal(run.reviewer.started.length, 1);
});

test("a review that asks for changes and a head held back are recorded by kind, on a pull request no run holds too", async () => {
  const run = await board({ held: false });
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: "c".repeat(40), at: START, body: "Review\nSend-back: paperwork" }];
  await run.look();
  await run.look();
  assert.deepEqual(recordedKinds(run.fixture.settings.stateDir), ["paperwork", "held"]);
});

test("HEY-440: a send-back is recorded with the word of its Reason: line", async () => {
  const run = await board({ held: false });
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: "c".repeat(40), at: START, body: "Review\nSend-back: code\nReason: untested" }];
  await run.look();
  assert.deepEqual(loadSendBacks(run.fixture.settings.stateDir).filter(({ kind }) => kind === "code").map(({ reason }) => reason), ["untested"]);
});

testEach<ReasonCase>("HEY-440: the reason of a review is the word on the line below its Send-back: line", [
  ...["untested", "acceptance", "contract", "paperwork", "other"].map((word) => ({ name: word, body: `v\nSend-back: code\nReason: ${word}`, reason: word })),
  { name: "in bold and backticks, after a blank line", body: "**Send-back:** `code`\n\n**Reason:** `contract`", reason: "contract" },
  { name: "none", body: "Send-back: code", reason: undefined },
  { name: "an unknown word", body: "Send-back: code\nReason: speed", reason: undefined },
  { name: "not below the Send-back: line", body: "Reason: untested\nSend-back: code", reason: undefined },
  { name: "no Send-back: line", body: "Reason: untested", reason: undefined },
], ({ body, reason }) => {
  assert.equal(reasonOfReview(body).reason, reason);
});

test("a head held after its reviewer started keeps one block and one round through the looks, and the block ends with the edit", async () => {
  const run = await board();
  edit(run);
  await run.look();
  assert.equal(run.reviewer.started.length, 1);
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START, body: "Review\nSend-back: paperwork" }];
  run.pull.body = "nothing declared";
  await assert.rejects(reviewByHand(run.live.ctx, run.url, { restart: true }), HandReviewRefusalError);
  const asked = [...(await run.look()), ...(await run.look()), ...(await run.look())];
  assert.equal(asked.filter((line) => line.includes("piece of paperwork")).length, 1, asked.join("\n"));
  assert.ok(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`)?.blocked?.misses, "the block stands");
  edit(run);
  await run.look();
  assert.equal(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`)?.blocked, undefined);
});

test("a fresh reviewer held for a head whose reviewer ended with no verdict keeps the block, and starts after the edit", async () => {
  const run = await board();
  edit(run);
  await run.look();
  run.pull.body = "nothing declared";
  run.reviewer.wrote({ pr: run.url, head: HEAD }, null);
  const lookLater = async () => { run.clock.ms += UNMENDED_MS; await run.look(); };
  for (let looks = 0; looks < 4; looks++) await lookLater();
  assert.equal(run.reviewer.started.length, 1);
  assert.ok(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`)?.blocked?.misses, "the block stands");
  edit(run);
  for (let looks = 0; looks < 4; looks++) await lookLater();
  assert.equal(run.reviewer.started.length, 2);
});

test("HEY-413: the note of a held head is one journal line, judged info though a file it names says failure, and the worker's list keeps its line breaks", async () => {
  const named = "src/ticket-mode/check-evidence/plant-failure-command.e2e.test.ts";
  const miss = { kind: "region" as const, what: `${named} is outside the Region and no line says why`, add: `Outside-Region: ${named} — <reason>` };
  const run = await board({ miss });
  let asked: string[] = [];
  const said = await stderrOf(async () => { asked = await run.look(); });
  const lines = said.split("\n");
  const note = lines.find((line) => line.includes("no reviewer started at")) ?? "";
  assert.ok(note.includes(miss.what) && note.includes(miss.add), `the whole note is on one line: ${said}`);
  assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, note).level, "info");
  assert.ok(asked[0].includes(`paperwork:\n1. ${miss.what}\n`), asked[0]);
});

test("HEY-413: a line of the note that holds a secret is withheld, and the rest of the note is still logged", async () => {
  const secret = MADE_UP_SECRETS["github-token"];
  const run = await board({ miss: { kind: "region" as const, what: "src/a.ts is outside the Region and no line says why", add: lineWith("github-token", secret) } });
  const said = await stderrOf(run.look);
  assert.ok(!said.includes(secret), said);
  assert.match(said, /no reviewer started at .*src\/a\.ts is outside the Region.*\[withheld: a line holding a secret\] level=info\n/);
});

for (const settled of ["MERGED", "CLOSED"]) {
  test(`HEY-543: a hold stored while the pull request was open stands while it is, and is lifted once it is ${settled.toLowerCase()} without a read`, async () => {
    const run = await board();
    await run.look();
    const open = present(await run.host.readReviewState(run.url), "the review state of the run's pull request");
    const answerFor = (state: string) => paperworkHold({ ctx: run.live.ctx, url: run.url, state: { ...open, view: { ...open.view, state } }, remember: () => {} });
    assert.match(String(await answerFor("OPEN")), /is missing 1 piece of paperwork/);
    assert.equal(await answerFor(settled), null);
    assert.equal(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`)?.blocked, undefined);
    assert.equal(run.asked.length, 1, "the reader was asked only for the first hold");
  });
}

test("HEY-543: a read that found the pull request closed is not remembered, so the head is read again once it is open", async () => {
  const run = await board();
  const open = present(await run.host.readReviewState(run.url), "the review state of the run's pull request");
  let reads = 0;
  const paperwork = async (): Promise<PaperworkAnswer> => ({ head: HEAD, misses: [], unchecked: [], isSettled: ++reads === 1 });
  const context = newPoolContext(run.fixture.store, run.fixture.deps({ codeHost: run.host, reviewer: run.reviewer, paperwork }));
  const look = () => paperworkHold({ ctx: context, url: run.url, state: open, remember: () => {} });
  await look();
  await look();
  await look();
  assert.equal(reads, 2, "the settled answer is read again, the complete one is not");
});

test("facts that cannot be read hold nothing back, and the log says so", async () => {
  const run = await board();
  run.facts.broken = true;
  const said = await stderrOf(run.look);
  assert.equal(run.reviewer.started.length, 1);
  assert.match(said, /its paperwork could not be read \(gh is down\)/);
});

test("a block lifted between the read and the marking keeps the time asked on its record, so the head asks for one round (HEY-417)", async () => {
  const run = await board();
  await reviewNewHeads(run.live.ctx);
  const word = await reviewerWordOn(run.live.ctx, run.entry(), [run.url]);
  edit(run);
  await reviewNewHeads(run.live.ctx);
  const key = `${run.url}@${HEAD}`;
  assert.equal(run.live.ctx.reviewerReposts.get(key)?.blocked, undefined, "the sweep lifted the block");
  run.clock.ms += 1;
  recordAsks(run.live.ctx, word);
  assert.equal(run.live.ctx.reviewerReposts.get(key)?.asked, run.clock.ms);
  assert.equal(readTold(run.fixture.settings.stateDir)[run.url]?.sets[0], setDigest(present(word.mends[0].misses, "the misses of the first mend")));
});

test("a record that is gone by the time of the marking is not written back (HEY-417)", async () => {
  const run = await board();
  await reviewNewHeads(run.live.ctx);
  const word = await reviewerWordOn(run.live.ctx, run.entry(), [run.url]);
  const key = `${run.url}@${HEAD}`;
  run.live.ctx.reviewerReposts.delete(key);
  recordAsks(run.live.ctx, word);
  assert.equal(run.live.ctx.reviewerReposts.has(key), false);
  assert.equal(readTold(run.fixture.settings.stateDir)[run.url]?.sets.length, 1);
});

/** A board whose finished run NBF-1 holds pull request 1, or with `held` false a followed one no run holds; its paperwork is `miss` while the body lacks `Outside-Region:`, and unreadable while `broken`. `missesOf` answers the misses of a body in place of `miss`. */
async function board({ held = true, miss = { kind: "region" as const, what: "src/a.ts is outside the Region and no line says why", add: LINE }, missesOf = undefined as MissesOf | undefined } = {}) {
  await loadReviewerGate();
  const clock = { ms: START };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.ms });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull("a11ign/nbl-ui-netbox", 1, { head: HEAD, settled: true, trust: "inside" });
  const pull = present(host.pullAt(url), "the pull request at the address");
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: START, ...(held && { outcome, pullStates: { [url]: "open" as const } }) }] });
  const asked: string[] = [];
  const facts = { broken: false };
  const paperwork = async (address: string): Promise<PaperworkAnswer> => {
    asked.push(address);
    if (facts.broken) return { unread: "gh is down" };
    const body = String(present(await host.readReviewState(address), "the review state at the address").view.body ?? "");
    const misses = missesOf?.(body) ?? (body.includes("Outside-Region:") ? [] : [miss]);
    return { head: pull.head, misses, unchecked: [] };
  };
  const live = { ctx: undefined as unknown as PoolContext };
  const reload = () => { live.ctx = newPoolContext(fixture.store, fixture.deps({ codeHost: host, reviewer, paperwork })); };
  reload();
  if (!held) addFollowed(fixture.settings.stateDir, { url, since: clock.ms });
  const entry = () => fixture.entry("NBF-1");
  const look = async (): Promise<string[]> => {
    if (!held) {
      await lookAtFollowed(live.ctx);
      return [];
    }
    await reviewNewHeads(live.ctx);
    const word = await reviewerWordOn(live.ctx, entry(), [url]);
    recordAsks(live.ctx, word);
    return word.lines;
  };
  const signals = () => { syncReviewBlocks(live.ctx); return loadSignals(fixture.settings.stateDir); };
  return { clock, url, pull, host, reviewer, fixture, live, reload, look, signals, asked, facts, entry };
}

/** What `work` wrote to standard error, which is where the board logs. */
async function stderrOf(work: StderrWork): Promise<string> {
  const said: string[] = [];
  const stop = captureStderr(said);
  try {
    await work();
    return said.join("");
  } finally {
    stop();
  }
}

/** Sends what is written to standard error into `said`, and returns how to stop that. */
function captureStderr(said: string[]): StderrRestore {
  const { write } = process.stderr;
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof write;
  return () => { process.stderr.write = write; };
}


/** `run`'s pull request with the line its miss asks for added to its description. */
function edit(run: PullRun): void {
  const { pull } = run;
  pull.body = `${pull.body ?? ""}\nOutside-Region: src/a.ts — the check needs it`;
}

/**
 * The kind of each send-back and held head recorded under `stateDirectory`, none when nothing is.
 * @param stateDirectory the board's state directory
 */
function recordedKinds(stateDirectory: string): string[] {
  const file = join(stateDirectory, "tickets", "send-backs.jsonl");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  return lines.map((line) => (JSON.parse(line) as RecordedKind).kind);
}
