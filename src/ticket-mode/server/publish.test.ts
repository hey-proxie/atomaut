/**
 * Tests of publishing: the publish gate the machine's settings set, when a run may be published, and the queue's publish workspace.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { markPublishRunning, markPublishStarting } from "../queue/queue-transitions.ts";
import { queueFinished, board } from "./board-fixture.ts";
import type { PublishBlock, PublishConfig, PublishQueueView, PublishRunView, PublishWhenView } from "./publish.types.ts";

async function assertPublishGate(publish: PublishBlock | undefined, outcome: "queued" | "refused") {
  const served = board({ port: 4747, ticketSettings: publish ? { publish } : {} });
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, PublishConfig];
  assert.equal(config.publish, outcome === "queued");
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  await queueFinished(served, { kind: "reviewed", prs: [pr] });
  if (outcome === "refused") {
    await assert.rejects(served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } }), /names no tickets.publish/);
    return;
  }
  await served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } });
  assert.deepEqual([served.store.get().publish?.keys, served.store.get().publish?.prs], [["NBF-1"], [pr]]);
  assert.ok(served.ticks.includes("tick"), "publishing wakes the pool");
  await assert.rejects(served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } }), /a publish run is under way/);
}

test("Publish queues one publish run for the ticked runs Ready to merge on a machine that publishes, and is refused on one that does not", async () => {
  const run = "Post {prs}, then write {dir}/published.json";
  for (const [publish, outcome] of [[{ run }, "queued"], [undefined, "refused"]] as const) await assertPublishGate(publish, outcome);
});

/**
 * What `/api/config` says about publishing for a machine with these ticket settings, and the board it was read from.
 * @param tickets the tickets block of the host file
 */
async function publishStates(tickets: Record<string, unknown>) {
  const served = board({ port: 4747, ticketSettings: tickets });
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, PublishConfig];
  return { served, said: [config.publish, config.publisher, config.reviewer] };
}

test("A11-161: /api/config says whether the publisher is on, off (installed and switched off) or none, and the reviewer is on, off-required or none; with no publisher Publish is refused", async () => {
  const publishing = { run: "Post {prs}, then write {dir}/published.json", connectors: ["^mcp__chat__send"] };
  const bare = await publishStates({});
  assert.deepEqual(bare.said, [false, "none", "none"], "no publisher and no reviewer: nothing extra is said");
  const on = await publishStates({ providers: { publish: { provider: "slack", ...publishing } } });
  assert.deepEqual(on.said, [true, "on", "none"]);
  const off = await publishStates({ providers: { publish: { provider: "slack", enabled: false, ...publishing } } });
  assert.deepEqual(off.said, [false, "off", "none"], "installed and switched off: the Publish buttons are hidden, and the page says publishing is off");
  await queueFinished(off.served, { kind: "reviewed", prs: [{ repo: "app", url: "https://github.com/x/app/pull/1" }] });
  await assert.rejects(off.served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } }), /names no tickets.publish/, "and nothing can be queued to publish");
  const atomic = await publishStates({ providers: { reviewer: { provider: "atomic" } } });
  assert.deepEqual(atomic.said, [false, "none", "on"]);
  const required = await publishStates({ providers: { reviewer: { provider: "atomic", enabled: false } } });
  assert.deepEqual(required.said, [false, "none", "off-required"], "required, since the block names a reviewer plugin: the banner is the page's");
  const notRequired = await publishStates({ providers: { reviewer: { provider: "atomic", enabled: false, required: false } } });
  assert.deepEqual(notRequired.said, [false, "none", "none"], "not required: people review here, and nothing extra is said");
  const none = await publishStates({ providers: { reviewer: { provider: "none", required: true } } });
  assert.deepEqual(none.said, [false, "none", "off-required"]);
});

async function assertPublishFollowsWhen(when: string | undefined, outcome: "queued" | "refused") {
  const publishing = { provider: "slack", run: "Post {prs}, then write {dir}/published.json" };
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  const served = board({ port: 4747, ticketSettings: { providers: { publish: { ...publishing, ...(when === undefined ? {} : { when }) } } } });
  await queueFinished(served, { kind: "reviewed", prs: [pr] });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, pullHeads: { [pr.url]: { head: "h1", approved: false, review: "none" as const, red: [], pending: [] } } })) });
  const [, view] = await served.api("GET", "/api/queue", { body: {} }) as [number, PublishWhenView];
  assert.equal(view.publishWhen, when ?? "ready-to-merge");
  if (outcome === "queued") {
    await served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } });
    assert.deepEqual(served.store.get().publish?.keys, ["NBF-1"]);
  } else {
    await assert.rejects(served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } }), /NBF-1 is not Ready to merge, so it cannot be published/);
  }
}

test("Publish follows the machine's tickets.providers.publish.when: a run awaiting only its review is queued where it is awaiting-review and refused by default, and /api/queue says which", async () => {
  for (const [when, outcome] of [[undefined, "refused"], ["awaiting-review", "queued"]] as const) await assertPublishFollowsWhen(when, outcome);
});

test("the queue the page reads carries the running publish run's workspace and pane, so each run it posts can link its terminal", async () => {
  const served = board({ port: 4747, ticketSettings: { publish: { run: "Post {prs}, then write {dir}/published.json" } } });
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  await queueFinished(served, { kind: "reviewed", prs: [pr] });
  await served.api("POST", "/api/publish", { body: { keys: ["NBF-1"] } });
  const read = async (): Promise<PublishRunView> => {
    const [, view] = await served.api("GET", "/api/queue", { body: {} }) as [number, PublishQueueView];
    return view.publish;
  };
  const queued = await read();
  assert.deepEqual([queued.phase, queued.workspace, queued.pane], ["queued", undefined, undefined], "queued, it has no pane yet");
  const starting = markPublishStarting(served.store.get(), 8);
  served.store.set(markPublishRunning(starting, "w9", "w9:p1"));
  const running = await read();
  assert.deepEqual([running.phase, running.workspace, running.pane], ["running", "w9", "w9:p1"]);
});
