// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker, the clock and the restart reads are all injected; nothing is spawned
/** HEY-258: every run is started with the board's host file in its Claude settings, and a start whose host file cannot be read is refused before a workspace opens. */
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import { temporaryDirectory } from "../../lib/tmp-fixture.ts";
import { createFakePublisher } from "../../plugins/fakes/publisher.ts";
import { afterMergeChecksPath, saveChecks } from "../after-merge/store.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { EmptyHostWork } from "./pool-start-host-file.types.ts";
import { queueWriter } from "../queue-store/queue.ts";
import { isHostFileReadable } from "../run-environment/host-file-check.ts";
import { isHostFileReadable as hostFileReadable } from "../run-environment/host-file-check.ts";
import assert from "node:assert/strict";
// eslint-disable-next-line clean-code/ts-types-in-types-file -- the fixture type stays beside the fixture import that only tests load, so the no-project-names scan keeps it out of product code
type HostFileFixture = ReturnType<typeof poolFixture>;

const HOST_FILE = "/work/.agent-org/host.json";
const TICKETS = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." },
  publish: { run: "Post these pull requests: {prs}, then write {dir}/published.json", connectors: ["^mcp__plugin_slack_slack__slack_send_message$"] } };

const CHECK: CheckRecord = { id: "NBF-9#1", key: "NBF-9", url: "https://linear.app/x/NBF-9", line: "It works.", owner: null, runner: "agent", evidence: "run it", listedAt: 1, state: "open" };


/** The `--settings` values of each `agent start` the herdr of `fixture` was asked for. */
const settingsGiven = (fixture: HostFileFixture): string[][] => fixture.herdr.calls.filter((arguments_) => arguments_.includes("start") && arguments_.includes("agent"))
  .map((arguments_) => arguments_.flatMap((argument, at) => (arguments_[at - 1] === "--settings" ? [argument] : [])));
const workspacesAsked = (fixture: HostFileFixture): number => fixture.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("create")).length;
const GIVEN = [[JSON.stringify({ env: { ATOMAUT_HOST: HOST_FILE } })]];

/** Run `work` with `ATOMAUT_HOST` set to nothing, and put it back however `work` ends. */
async function withEmptyHostEnvironment(work: EmptyHostWork): Promise<void> {
  const before = process.env.ATOMAUT_HOST;
  process.env.ATOMAUT_HOST = "";
  const done = await attemptAsync(work);
  process.env.ATOMAUT_HOST = before;
  if (!done.ok) throw done.error;
}

const newTicketRun = (fixture: HostFileFixture, mode: "quick" | "verify" = "quick"): void => {
  fixture.store.set(queueWriter(fixture.store.get(), { id: "w1", request: "file it", mode, placement: "auto", form: {}, ...(mode === "verify" ? { checks: ["NBF-9#1"] } : {}) }, 0));
};
const publishRun = (fixture: HostFileFixture): void => {
  fixture.store.set({ ...fixture.store.get(), publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: 0 } });
};
const publisher = createFakePublisher(TICKETS.publish.connectors, { model: "haiku", effort: "low" });

test("a ticket run starts Claude with the pool's host file in its settings", async () => {
  const fixture = poolFixture({ keys: ["NBF-1"] });
  await fixture.pool.tick();
  assert.deepEqual(settingsGiven(fixture), GIVEN);
});

for (const mode of ["quick", "verify"] as const) {
  test(`a ${mode} run of the board's own starts Claude with the pool's host file in its settings`, async () => {
    const fixture = poolFixture({ keys: [], tickets: TICKETS });
    saveChecks(afterMergeChecksPath(fixture.settings.stateDir), { checks: { "NBF-9#1": CHECK } });
    newTicketRun(fixture, mode);
    await fixture.pool.tick();
    assert.deepEqual(settingsGiven(fixture), GIVEN);
  });
}

test("a publish run starts Claude with the pool's host file in its settings", async () => {
  const fixture = poolFixture({ keys: [], tickets: TICKETS });
  publishRun(fixture);
  await fixture.restart({ publisher }).tick();
  assert.deepEqual(settingsGiven(fixture), GIVEN);
});

test("a host file that cannot be read refuses each kind of start, naming the variable and the path, and herdr is asked for no workspace", async () => {
  const refusal = `ATOMAUT_HOST would name ${HOST_FILE}, which cannot be read`;
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: TICKETS });
  newTicketRun(fixture);
  publishRun(fixture);
  await fixture.restart({ publisher, hostFileReadable: () => false }).tick();
  assert.equal(workspacesAsked(fixture), 0);
  const ended = JSON.stringify(fixture.entry("NBF-1"));
  assert.ok(ended.includes(`NBF-1: not started: ${refusal}`), ended);
  assert.ok(fixture.store.get().writers?.[0].failure?.includes(`the new-ticket run: not started: ${refusal}`), fixture.store.get().writers?.[0].failure);
  const publish = JSON.stringify(fixture.store.get().publish);
  assert.ok(publish.includes(`the publish run: not started: ${refusal}`), publish);
});

test("a host file that can be read starts the run", async () => {
  const asked: string[] = [];
  const fixture = poolFixture({ keys: ["NBF-1"] });
  await fixture.restart({ hostFileReadable: (path) => { asked.push(path); return true; } }).tick();
  assert.deepEqual([asked, workspacesAsked(fixture)], [[HOST_FILE], 1]);
});

test("an empty ATOMAUT_HOST is no host file: the run starts, with no --settings", async () => {
  await withEmptyHostEnvironment(async () => {
    const fixture = poolFixture({ keys: ["NBF-1"] });
    await fixture.restart({ hostFile: undefined, hostFileReadable: () => false }).tick();
    assert.deepEqual(settingsGiven(fixture), [[]]);
  });
});

test("the read the instance passes is true for a file, and false for a missing path and a directory", () => {
  const directory = temporaryDirectory("ticket-host-file-");
  writeFileSync(join(directory, "host.json"), "{}\n");
  assert.deepEqual([isHostFileReadable(join(directory, "host.json")), isHostFileReadable(join(directory, "absent.json")), isHostFileReadable(directory)], [true, false, false]);
});
