// @ts-check
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow, fakeRowPull, messagingHost, noGh } from "../../plugins/fakes/messages/messaging-world.test.support.ts";
import { createLedger } from "../ledger/ledger.ts";
import { createGhReaders } from "../placeholders/gh-readers.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { createReply } from "./reply.ts";
import { NOW, PLACEHOLDERS_ONLY, REPO, scratch, STAMP } from "./reply-fixture.ts";

afterEach(() => forgetActivation());

/** The fake code host in place, its tracker `REPO`; its world is what the readers read. */
const codeHost = () => messagingHost(REPO).world;
const systemctlOf = (output: string) => async () => output;
const noSystemctl = systemctlOf("");
/**
 * The `gh` the readers are handed fails the case if it is ever run, so the reads go to the fake code host. The paths and argument lists the reads build are held beside the operations, in `plugins/github/rows/messaging-rows.test.ts`.
 */
const readersOver = () => createGhReaders({ gh: noGh, systemctl: noSystemctl, repo: REPO });

describe("createGhReaders: the real reads, over the fake code host and a fake systemctl", () => {
  test("issue: its state and label names; a PULL REQUEST number is refused with the remedy (the issues endpoint answers for both)", async () => {
    const world = codeHost();
    world.rows.set(10, fakeRow(world, 10, { labels: ["ready", "lane:any"] }));
    world.pulls.set(11, fakeRowPull(11));
    const readers = readersOver();
    assert.deepEqual(await readers.issue(10), { number: 10, state: "open", labels: ["ready", "lane:any"] });
    await assert.rejects(() => readers.issue(11), /ask for \{\{pr:11\.state\}\}/);
  });

  test("pr: merged reads 'merged' (not 'closed'), and an EMPTY reviewDecision reads 'none'", async () => {
    const world = codeHost();
    world.pulls.set(1, fakeRowPull(1, { merged: true, mergedAt: "2026-10-02T10:00:00Z", reviewDecision: "APPROVED" }));
    world.pulls.set(2, fakeRowPull(2, { reviewDecision: "" }));
    const readers = readersOver();
    assert.deepEqual(await readers.pr(1), { number: 1, state: "merged", review: "APPROVED" });
    assert.deepEqual(await readers.pr(2), { number: 2, state: "open", review: "none" });
  });

  test("run: the status and the conclusion; a run still going has a null conclusion, which `{{run:N.conclusion}}` refuses to render (placeholders.test.ts)", async () => {
    const world = codeHost();
    world.reports.messaging.runs.set(5, { conclusion: "success", status: "completed" });
    world.reports.messaging.runs.set(6, { conclusion: null, status: "in_progress" });
    const readers = readersOver();
    assert.deepEqual(await readers.run(5), { status: "completed", conclusion: "success" });
    assert.deepEqual(await readers.run(6), { status: "in_progress", conclusion: null });
  });

});

describe("createGhReaders: the real reads, over the fake code host and a fake systemctl", () => {
  test("ready counts the rows the watcher counts as waiting, and the last merge is the newest merged_at", async () => {
    const world = codeHost();
    world.rows.set(1, fakeRow(world, 1, { labels: ["ready"] }));
    world.rows.set(2, fakeRow(world, 2, { labels: ["ready", "hold"] }));
    world.pulls.set(3, fakeRowPull(3, { labels: ["ready"] }));
    world.pulls.set(20, fakeRowPull(20, { merged: true, mergedAt: "2026-10-02T10:00:00Z" }));
    world.pulls.set(21, fakeRowPull(21, { closedAt: "2026-10-02T12:00:00Z" }));
    world.pulls.set(22, fakeRowPull(22, { merged: true, mergedAt: "2026-10-02T11:00:00Z" }));
    const readers = readersOver();
    assert.deepEqual(await readers.ready(), { count: 1 }, "an open row labelled ready and not held; a pull request labelled ready is not a row");
    assert.deepEqual(await readers.lastMerge(), { at: Date.parse("2026-10-02T11:00:00Z") });
  });

  test("unit: ActiveState; a unit systemd does not know THROWS (its show prints ActiveState=inactive for a name it never heard of)", async () => {
    const known = createGhReaders({ gh: noGh, systemctl: systemctlOf("ActiveState=active\nLoadState=loaded\n"), repo: REPO });
    assert.deepEqual(await known.unit("work-tick"), { state: "active" });
    const unknown = createGhReaders({ gh: noGh, systemctl: systemctlOf("ActiveState=inactive\nLoadState=not-found\n"), repo: REPO });
    await assert.rejects(() => unknown.unit("nonesuch"), /no unit named nonesuch/);
  });

  test("unit: only `--user show <name> -p ...` is ever asked of systemctl", async () => {
    const argvs: string[][] = [];
    const readers = createGhReaders({ gh: noGh, systemctl: async (argv) => { argvs.push(argv); return "ActiveState=active\nLoadState=loaded"; }, repo: REPO });
    await readers.unit("work-tick");
    assert.deepEqual(argvs, [["--user", "show", "work-tick", "-p", "ActiveState,LoadState"]]);
  });

  test("end to end over the real readers: a reply through createGhReaders says what the fake GitHub says, and a GitHub that fails refuses it", async () => {
    const world = codeHost();
    world.pulls.set(2881, fakeRowPull(2881, { merged: true, mergedAt: "2026-10-02T10:00:00Z", reviewDecision: "APPROVED" }));
    const provider = createFakeProvider();
    const ledger = createLedger({ path: join(scratch, "e2e.jsonl"), now: () => NOW });
    const reply = createReply({ send: (m) => provider.send(m), ledger, readers: readersOver(), now: () => NOW });
    const sentText = await reply.send(PLACEHOLDERS_ONLY.replace("; {{ready.count}} ready", ""));
    assert.equal(sentText.outcome, "sent");
    assert.equal(provider.sent[0].text, `#2881 is merged, review APPROVED.\n\n${STAMP}`);
    world.failures.set("restGetAsync", new Error("HTTP 502"));
    const down = createReply({ send: (m) => provider.send(m), ledger, readers: readersOver(), now: () => NOW });
    const refusedDown = await down.send("{{pr:2881.state}}");
    assert.equal(refusedDown.outcome, "refused");
    assert.equal(provider.sent.length, 1);
  });
});
