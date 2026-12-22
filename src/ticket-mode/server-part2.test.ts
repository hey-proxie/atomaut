/**
 * Split out of `src/ticket-mode/server.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { markPublishRunning, markPublishStarting } from "./queue/queue-transitions.ts";
import { markWriterRunning, markWriterStarting, queueWriter, writerFailed } from "./queue.ts";
import { refusal } from "./local-http.ts";
import { checkGhWrapperAtStart, runNodeProgram, holdsKey } from "./server.ts";
import type { TicketSource } from "./source.ts";
import { createFakeExposure } from "../plugins/fakes/exposure.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";

import {
  KEY, LOOPBACK_TERMINAL, WRITER, board, creating, epicBoard, exposureOf, freePort, keyed,
  overHttp, placedBy, queueFinished, tailnetTerminalOf, terminalOf, ticket,
} from "./server.test.support.ts";

test("A11-161: /api/config says whether the publisher is on, off (installed and switched off) or none, and the reviewer is on, off-required or none; with no publisher Publish is refused", async () => {
  const publishing = { run: "Post {prs}, then write {dir}/published.json", connectors: ["^mcp__chat__send"] };
  const states = async (tickets: Record<string, unknown>) => {
    const served = board(4747, tickets);
    const [, config] = await served.api("GET", "/api/config", {}) as [number, { publish: boolean; publisher: string; reviewer: string }];
    return { served, said: [config.publish, config.publisher, config.reviewer] };
  };
  assert.deepEqual((await states({})).said, [false, "none", "none"], "no publisher and no reviewer: nothing extra is said");
  assert.deepEqual((await states({ providers: { publish: { provider: "slack", ...publishing } } })).said, [true, "on", "none"]);
  const off = await states({ providers: { publish: { provider: "slack", enabled: false, ...publishing } } });
  assert.deepEqual(off.said, [false, "off", "none"], "installed and switched off: the Publish buttons are hidden, and the page says publishing is off");
  await queueFinished(off.served, { kind: "reviewed", prs: [{ repo: "app", url: "https://github.com/x/app/pull/1" }] });
  await assert.rejects(off.served.api("POST", "/api/publish", { keys: ["NBF-1"] }), /names no tickets.publish/, "and nothing can be queued to publish");
  assert.deepEqual((await states({ providers: { reviewer: { provider: "atomic" } } })).said, [false, "none", "on"]);
  assert.deepEqual((await states({ providers: { reviewer: { provider: "atomic", enabled: false } } })).said, [false, "none", "off-required"], "required, since the block names a reviewer plugin: the banner is the page's");
  assert.deepEqual((await states({ providers: { reviewer: { provider: "atomic", enabled: false, required: false } } })).said, [false, "none", "none"], "not required: people review here, and nothing extra is said");
  assert.deepEqual((await states({ providers: { reviewer: { provider: "none", required: true } } })).said, [false, "none", "off-required"]);
});

test("Publish follows the machine's tickets.providers.publish.when: a run awaiting only its review is queued where it is awaiting-review and refused by default, and /api/queue says which", async () => {
  const publishing = { provider: "slack", run: "Post {prs}, then write {dir}/published.json" };
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  for (const [when, queued] of [[undefined, false], ["awaiting-review", true]] as const) {
    const served = board(4747, { providers: { publish: { ...publishing, ...(when === undefined ? {} : { when }) } } });
    await queueFinished(served, { kind: "reviewed", prs: [pr] });
    served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, pullHeads: { [pr.url]: { head: "h1", approved: false, review: "none" as const, red: [], pending: [] } } })) });
    const [, view] = await served.api("GET", "/api/queue", {}) as [number, { publishWhen: string }];
    assert.equal(view.publishWhen, when ?? "ready-to-merge");
    if (queued) {
      await served.api("POST", "/api/publish", { keys: ["NBF-1"] });
      assert.deepEqual(served.store.get().publish?.keys, ["NBF-1"]);
    } else {
      await assert.rejects(served.api("POST", "/api/publish", { keys: ["NBF-1"] }), /NBF-1 is not Ready to merge, so it cannot be published/);
    }
  }
});

test("the queue the page reads carries the running publish run's workspace and pane, so each run it posts can link its terminal", async () => {
  const served = board(4747, { publish: { run: "Post {prs}, then write {dir}/published.json" } });
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  await queueFinished(served, { kind: "reviewed", prs: [pr] });
  await served.api("POST", "/api/publish", { keys: ["NBF-1"] });
  const read = async () => (await served.api("GET", "/api/queue", {}) as [number, { publish: { phase: string; workspace?: string; pane?: string } }])[1].publish;
  const queued = await read();
  assert.deepEqual([queued.phase, queued.workspace, queued.pane], ["queued", undefined, undefined], "queued, it has no pane yet");
  served.store.set(markPublishRunning(markPublishStarting(served.store.get(), 8), "w9", "w9:p1"));
  const running = await read();
  assert.deepEqual([running.phase, running.workspace, running.pane], ["running", "w9", "w9:p1"]);
});

test("A11-355: Retry is the pool's: a run it retries answers 200 with the run queued, and one it cannot retry answers 409 saying why, not a 200 over an unchanged run", async () => {
  const served = board();
  // A run parked on a question: its agent may still be answered, so the pool refuses to retry it until Close has ended it.
  await queueFinished(served, { kind: "needs-human", reason: "which colour?" });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, workspace: "w1", pane: "w1:p1" })) });
  const [refused, refusal] = await served.api("POST", "/api/queue/NBF-1/retry", {}) as [number, { error: string }];
  assert.equal(refused, 409);
  assert.equal(refusal.error, "NBF-1 still holds its workspace: close it first, so it was not retried");
  assert.equal(served.store.get().entries[0].phase, "finished", "and the run is as it was");
  const [absent, nobody] = await served.api("POST", "/api/queue/NBF-9/retry", {}) as [number, { error: string }];
  assert.deepEqual([absent, nobody.error], [409, "NBF-9 is not on the board, so it was not retried"]);
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, workspace: undefined, pane: undefined })) });
  const [ok, view] = await served.api("POST", "/api/queue/NBF-1/retry", {}) as [number, { entries: { phase: string }[] }];
  assert.deepEqual([ok, view.entries[0].phase, served.ticks.filter((tick) => tick.startsWith("retry"))], [200, "queued", ["retry NBF-1", "retry NBF-9", "retry NBF-1"]]);
});

test("remove, stop, close, dismiss and max go through the board", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1", "NBF-2"], model: "sonnet", effort: "high" });
  await served.api("POST", "/api/queue/NBF-1/remove", {});
  await served.api("POST", "/api/queue/NBF-2/stop", {});
  await served.api("POST", "/api/queue/NBF-2/close", {});
  await served.api("POST", "/api/queue/NBF-2/dismiss", {});
  await served.api("POST", "/api/max", { max: 5 });
  assert.deepEqual(served.store.get().entries.map((e) => e.ticket.key), ["NBF-2"]);
  assert.ok(served.ticks.includes("remove NBF-1"), "Remove is the pool's, which puts a queued run's ticket back before the run leaves the queue");
  assert.ok(served.ticks.includes("stop NBF-2"));
  assert.ok(served.ticks.includes("close NBF-2"), "a parked run's workspace is the pool's to close");
  assert.ok(served.ticks.includes("dismiss NBF-2"), "Dismiss is the pool's, which closes a parked run's workspace before the run leaves the board");
  assert.equal(served.store.get().max, 5);
});

test("HEY-5: a run's input action is the pool's typing, and the list sends the run's idle clock for needs_attention", async () => {
  const typed: unknown[] = [];
  const served = board(4747, {}, {});
  const pool = { typeIntoPane: async (key: string, input: unknown) => { typed.push([key, input]); return { key, pane: "w1:p1", sent: "keys esc", screen: null }; } };
  const typing = board(4747, {}, { pool: pool as never });
  assert.deepEqual(await typing.api("POST", "/api/queue/NBF-1/input", { keys: ["esc"] }), [200, { key: "NBF-1", pane: "w1:p1", sent: "keys esc", screen: null }]);
  assert.deepEqual(typed, [["NBF-1", { kind: "keys", keys: ["esc"] }]]);
  assert.deepEqual(await served.api("POST", "/api/queue/NBF-1/input", { keys: ["esc"] }), [501, { error: "this board's pool types into no pane" }]);
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, phase: "running" as const, idleSince: 3, idleBackground: true as const })) });
  const [, view] = await served.api("GET", "/api/queue", {}) as [number, { entries: { idleSince?: number; idleBackground?: true }[] }];
  assert.deepEqual([view.entries[0].idleSince, view.entries[0].idleBackground], [3, true]);
});

test("HEY-5: the board's pull request review route is the pool's review, and a board whose pool has none says so", async () => {
  const asked: unknown[] = [];
  const pool = { review: async (url: string, how: unknown) => { asked.push([url, how]); return { said: "started reviewer-7" }; } };
  const body = { pull: "https://github.com/a11ign/lab/pull/7", restart: true, confirm: true };
  assert.deepEqual(await board(4747, {}, { pool: pool as never }).api("POST", "/api/pulls/review", body), [200, { said: "started reviewer-7" }]);
  assert.deepEqual(asked, [["https://github.com/a11ign/lab/pull/7", { restart: true }]]);
  assert.deepEqual(await board().api("POST", "/api/pulls/review", body), [501, { error: "this board's pool starts no review by hand" }]);
});

test("A11-91: Apply and Discard edit go through the pool, and only as a person's POST", async () => {
  const served = board();
  await served.api("POST", "/api/queue/NBF-1/apply-edit", {});
  await served.api("POST", "/api/queue/NBF-1/discard-edit", {});
  assert.deepEqual(served.ticks.filter((tick) => tick !== "tick"), ["apply-edit NBF-1", "discard-edit NBF-1"], "the pool applies and discards, in the order asked");
});

test("the page is given the machine's terminal address, or null when it serves none", async () => {
  const [, config] = await board().api("GET", "/api/config", {}) as [number, any];
  assert.equal(config.terminal, null);
});

test("the page is given the pattern a ticket's plan is named by, or null when the machine names none", async () => {
  const [, none] = await board().api("GET", "/api/config", {}) as [number, any];
  assert.equal(none.plan, null);
  const [, named] = await board(4747, { plan: "-plan-[^/]*\\.md$" }).api("GET", "/api/config", {}) as [number, any];
  assert.equal(named.plan, "-plan-[^/]*\\.md$");
});

test("over HTTP: the instance serves no page and no pairing: a request without its key is refused, and with it the page's paths are not found", async () => {
  await overHttp(async (base) => {
    for (const path of ["/", "/board-view.js", "/api/queue"]) {
      const refused = await fetch(`${base}${path}`);
      assert.equal(refused.status, 401, path);
      assert.equal(refused.headers.get("content-type"), "application/json");
      assert.match((await refused.json() as { error: string }).error, /an atomaut instance, which serves no page and answers only to its key: open the board with atomaut ticket:ui/);
    }
    for (const [method, path] of [["GET", "/"], ["GET", "/board-view.js"], ["POST", "/api/pair-code"], ["POST", "/pair"], ["GET", "/api/connections"]]) {
      const answer = await fetch(`${base}${path}`, { method, headers: keyed });
      assert.equal(answer.status, 404, `${method} ${path}`);
      assert.equal(answer.headers.get("content-type"), "application/json");
    }
    assert.equal((await fetch(`${base}/api/queue`, { headers: keyed })).status, 200);
  });
});

test("over HTTP: a browser's session cookie opens nothing on the instance", async () => {
  await overHttp(async (base) => {
    assert.equal((await fetch(`${base}/api/queue`, { headers: { cookie: `ticket_session=${"s".repeat(48)}` } })).status, 401);
    assert.equal((await fetch(`${base}/api/queue`, { headers: { cookie: `ticket_session=${KEY}` } })).status, 401, "not even the key as a cookie");
  });
});

test("the instance is paired by its key in the header alone, compared whole", () => {
  assert.equal(holdsKey({ headers: { "x-ticket-token": KEY } }, KEY), true);
  assert.equal(holdsKey({ headers: { "x-ticket-token": "wrong" } }, KEY), false);
  assert.equal(holdsKey({ headers: { "x-ticket-token": `${"a".repeat(47)}\u00e9` } }, KEY), false, "a header of the key's length but more bytes is refused, not thrown");
  assert.equal(holdsKey({ headers: {} }, KEY), false);
});

test("A11-257: over HTTP, recording a fix needs the board's key as every other POST does", async () => {
  await overHttp(async (base) => {
    const unkeyed = await fetch(`${base}/api/interventions`, { method: "POST", body: JSON.stringify({ what: "x" }) });
    assert.equal(unkeyed.status, 401);
    const recorded = await fetch(`${base}/api/interventions`, { method: "POST", headers: keyed, body: JSON.stringify({ what: "x" }) });
    assert.equal(recorded.status, 200);
    assert.equal(((await (await fetch(`${base}/api/interventions`, { headers: keyed })).json()) as { today: number }).today, 1);
  });
});

test("over HTTP: a body that is not JSON is a 400, and the instance keeps answering", async () => {
  await overHttp(async (base) => {
    const bad = await fetch(`${base}/api/paused`, { method: "POST", headers: keyed, body: "{" });
    assert.equal(bad.status, 400);
    assert.equal((await fetch(`${base}/api/queue`, { headers: keyed })).status, 200);
  });
});

test("over HTTP: a request body over 64 KB is refused, even with the key", async () => {
  await overHttp(async (base) => {
    const big = await fetch(`${base}/api/queue`, { method: "POST", headers: keyed, body: JSON.stringify({ keys: ["x".repeat(70_000)] }) });
    assert.equal(big.status, 400);
    assert.match((await big.json() as { error: string }).error, /over 65536 bytes/);
  });
});

test("A11-69: the board says which tickets the Pick view lists, and why it is empty, naming the key's person only when it lists theirs", async () => {
  const [, config] = await board().api("GET", "/api/config", {}) as [number, { pick: string }];
  assert.equal(config.pick, "assigned to you");
  let asked = 0;
  const named = board(4747, {}, { source: { assigned: async () => [], read: async () => null, download: async () => [], viewer: async () => { asked += 1; return "Dan Beck"; } } });
  const [status, pick] = await named.api("GET", "/api/pick", {}) as [number, { empty: string }];
  assert.equal(status, 200);
  assert.match(pick.empty, /^No open tickets are assigned to Dan Beck,.*tickets\.pick/);
  const failing = board(4747, {}, { source: { assigned: async () => [], read: async () => null, download: async () => [], viewer: async () => { throw new Error("Linear answered 500"); } } });
  assert.match((await failing.api("GET", "/api/pick", {}) as [number, { empty: string }])[1].empty, /^No open tickets are assigned to you,/, "a tracker that cannot say whose key it is reads as you");
  const team = board(4747, { pick: { team: "A11" } }, { source: { assigned: async () => [], read: async () => null, download: async () => [], viewer: async () => { asked += 1; return "x"; } } });
  const [, teamConfig] = await team.api("GET", "/api/config", {}) as [number, { pick: string }];
  assert.equal(teamConfig.pick, "open in team A11");
  assert.match((await team.api("GET", "/api/pick", {}) as [number, { empty: string }])[1].empty, /^Team A11 has no open tickets/);
  assert.equal(asked, 1, "a team's list names no person, so none is asked for");
});

test("A11-108: the config names the Assignee filter's default and the key's person, read once and kept; a failed read is null and is asked again", async () => {
  let asked = 0;
  let down = true;
  const tracker: TicketSource = {
    assigned: async () => [{ ...ticket("NBF-1"), assignee: { id: "dan", name: "Dan Beck" } }, { ...ticket("NBF-2"), assignee: null }], read: async () => null, download: async () => [],
    me: async () => { asked += 1; if (down) throw new Error("Linear answered 500"); return { id: "dan", name: "Dan Beck" }; },
  };
  const served = board(4747, {}, {}, tracker);
  const [, failed] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.equal(failed.viewer, null, "a tracker that cannot say whose key it is gives null, and the page lists every ticket");
  assert.deepEqual([failed.pickDefault, failed.pickOpen], ["you", "open"]);
  down = false;
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual(config.viewer, { id: "dan", name: "Dan Beck" });
  await served.api("GET", "/api/config", {});
  assert.equal(asked, 2, "the failed read is asked again, and the one that worked is kept");
  const [, list] = await served.api("GET", "/api/tickets", {}) as [number, any[]];
  assert.deepEqual(list.map((t) => t.assignee), [{ id: "dan", name: "Dan Beck" }, null], "each ticket carries its assignee, unassigned as null");
});

test("A11-108: a team or a project names Anyone as the default and its own words for it, and reads no person", async () => {
  const [, config] = await board(4747, { pick: { team: "A11" } }).api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual([config.pickDefault, config.pickOpen], ["anyone", "open in team A11"]);
  const [, mine] = await board().api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual([mine.pickDefault, mine.pickOpen], ["you", "open"]);
});

test("A11-429: a parent sent to /api/queue is queued as its open sub-issues, never itself, beside the ordinary tickets with it, and an epic of epics down to its leaves", async () => {
  const served = epicBoard(null);
  await served.api("GET", "/api/tickets", {});
  const [, queue] = await served.api("POST", "/api/queue", { keys: ["A11-30", "A11-24", "A11-25"], model: "opus", effort: "high" }) as [number, any];
  assert.deepEqual(queue.entries.map((e: any) => e.ticket.key), ["A11-30", "A11-25", "A11-26", "A11-27"],
    "the ordinary ticket, then A11-24's sub-issues in identifier order; A11-25, named twice, is queued once, and A11-24 is not queued");
  const nested = epicBoard(null);
  const [, deep] = await nested.api("POST", "/api/queue", { keys: ["A11-40"], model: "opus", effort: "high" }) as [number, any];
  assert.deepEqual(deep.entries.map((e: any) => e.ticket.key), ["A11-25", "A11-26", "A11-27", "A11-41"], "A11-40's sub-issue A11-24 is itself a parent, so its own sub-issues are queued");
  const source: TicketSource = createFakeTracker([{ ...ticket("A11-24"), children: ["A11-25"] }, ticket("A11-25")]);
  await overHttp(async (base) => {
    const answer = await fetch(`${base}/api/queue`, { method: "POST", headers: keyed, body: JSON.stringify({ keys: ["A11-24"], model: "opus", effort: "high" }) });
    assert.equal(answer.status, 200, "not the 400 that queued nothing (A11-429)");
    assert.deepEqual(((await answer.json()) as any).entries.map((e: any) => e.ticket.key), ["A11-25"]);
  }, { source });
});

test("A11-76: Queue its children queues a parent's open sub-issues in their blocking order, read afresh, and wakes the pool", async () => {
  const asked: string[][] = [];
  const served = epicBoard(async (keys) => {
    asked.push([...keys]);
    return new Map([["A11-25", [{ key: "A11-27", state: "started", status: "In Progress", pulls: {} }]], ["A11-26", []], ["A11-27", [{ key: "A11-26", state: "unstarted", status: "Todo", pulls: {} }]]]);
  });
  await served.api("GET", "/api/tickets", {});
  const [status, answer] = await served.api("POST", "/api/queue-children", { key: "A11-24", model: "sonnet", effort: "max" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(answer.keys, ["A11-26", "A11-27", "A11-25"]);
  assert.equal(answer.note, null, "the order is the tracker's, so nothing needs saying");
  assert.deepEqual(answer.queue.entries.map((e: any) => [e.ticket.key, e.model, e.effort]), [["A11-26", "sonnet", "max"], ["A11-27", "sonnet", "max"], ["A11-25", "sonnet", "max"]]);
  assert.deepEqual(asked, [["A11-27", "A11-25", "A11-26"]], "the blockers of every child, in one read");
  assert.deepEqual(served.reads, ["A11-24", "A11-26", "A11-27"], "the parent is read afresh, and a child the list holds (A11-25) is not read again");
  assert.deepEqual(served.ticks, ["tick"]);
});

test("A11-76: Queue its children goes by identifier where the tracker gives no order, says so, leaves out a child that is itself a parent, and refuses a ticket with none open", async () => {
  const served = epicBoard(null);
  const [, plain] = await served.api("POST", "/api/queue-children", { key: "A11-24", model: "opus", effort: "high" }) as [number, any];
  assert.deepEqual(plain.keys, ["A11-25", "A11-26", "A11-27"]);
  assert.equal(plain.note, "the tracker gives no blocking order, so they are queued in identifier order");
  const [, nested] = await served.api("POST", "/api/queue-children", { key: "A11-40", model: "opus", effort: "high" }) as [number, any];
  assert.deepEqual(nested.keys, ["A11-41"]);
  assert.match(nested.note, /A11-24 is itself a parent, so not queued: queue its children from its own row/);
  await assert.rejects(served.api("POST", "/api/queue-children", { key: "A11-30", model: "opus", effort: "high" }), /^Error: A11-30 has no open sub-issues: queue it as it is$/);
  await assert.rejects(served.api("POST", "/api/queue-children", { key: "A11-404", model: "opus", effort: "high" }), /no ticket A11-404/);
  await assert.rejects(served.api("POST", "/api/queue-children", { key: "A11-24", model: "gpt", effort: "high" }), /model must be one of/);
});

test("with an exposure that serves the terminal under a name, the page is handed its address, unless the stored one names another machine", async () => {
  assert.equal(await terminalOf(board(4747, { terminal: LOOPBACK_TERMINAL }, exposureOf("agents.tail1234.ts.net"))), tailnetTerminalOf(9444), "a loopback address is replaced");
  assert.equal(await terminalOf(board(4747, {}, exposureOf("agents.tail1234.ts.net"))), tailnetTerminalOf(9444), "an absent address is the exposure's");
  assert.equal(await terminalOf(board(4747, {}, exposureOf("agents.tail1234.ts.net", { ui: 9443, terminal: 9555 }))), tailnetTerminalOf(9555), "the terminal's port is the exposure's");
  const other = "https://other.example.ts.net/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(await terminalOf(board(4747, { terminal: other }, exposureOf("agents.tail1234.ts.net"))), other, "another machine's address is kept");
  const nameless = Object.assign(createFakeExposure("agents.tail1234.ts.net"), { machineName: async () => null });
  assert.equal(await terminalOf(board(4747, { terminal: LOOPBACK_TERMINAL }, { exposure: nameless })), LOOPBACK_TERMINAL, "a name that cannot be read hands over the stored address");
  assert.equal(await terminalOf(board(4747, { terminal: LOOPBACK_TERMINAL }, exposureOf(null))), LOOPBACK_TERMINAL, "an exposure that serves nothing changes nothing");
  assert.equal(await terminalOf(board(4747, { terminal: LOOPBACK_TERMINAL })), LOOPBACK_TERMINAL, "and a board given none serves on loopback");
});

test("A11-480: the board answers its page's address from its exposure: the tailnet address for the page's port, else the loopback one", async () => {
  const pageOf = async (b: ReturnType<typeof board>) => (await b.api("GET", "/api/page-address", {}))[1];
  assert.deepEqual(await pageOf(board(4747, {}, exposureOf("agents.tail1234.ts.net"))), { page: "https://agents.tail1234.ts.net:9443/", reach: "tailnet" });
  assert.deepEqual(await pageOf(board(4747, { uiPort: 4800 }, exposureOf(null))), { page: "http://127.0.0.1:4800/", reach: "loopback" });
});

test("an exposure that serves nothing is never asked for a name, and the name that cannot be read is said once", async () => {
  const local = createFakeExposure();
  await terminalOf(board(4747, { terminal: LOOPBACK_TERMINAL }, { exposure: local }));
  assert.deepEqual(local.calls, [], "loopback needs no name");
  const said: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => { said.push(String(line)); return true; }) as typeof process.stderr.write;
  try {
    const served = board(4747, { terminal: LOOPBACK_TERMINAL }, { exposure: Object.assign(createFakeExposure("agents.tail1234.ts.net"), { machineName: async () => null }) });
    await terminalOf(served);
    await terminalOf(served);
  } finally {
    process.stderr.write = write;
  }
  assert.deepEqual(said, ["ticket:serve: the exposure cannot name this machine (is it running?), so the board is handed the stored terminal address\n"]);
});

test("the instance answers no tailnet Host: it is reached on its loopback alone", () => {
  assert.match(refusal({ headers: { host: "agents.tail1234.ts.net:4747" }, method: "GET" }, 4747) ?? "", /answers only to its own host/);
});

test("A11-84: the start-up runs the host module's check in a child process, and a clean run says nothing", async () => {
  const said: string[] = [];
  const asked: string[] = [];
  await checkGhWrapperAtStart({ err: (line) => said.push(line), run: (program) => { asked.push(program); return { status: 0 }; } });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /host-units\/gh-wrapper-and-notes\.ts".*\.then\(\(host\) => host\.startupGhWrapper\(\)\)/s, "the child loads the host module and runs its check");
  assert.equal(said.join(""), "", "the child logs its own findings, so a clean start adds nothing");
});

test("A11-84: a child that exits non-zero is an ERROR line, and the instance is not stopped: the check returns", async () => {
  const said: string[] = [];
  await assert.doesNotReject(checkGhWrapperAtStart({ err: (line) => said.push(line), run: () => ({ status: 1 }) }));
  assert.equal(said.join(""), "ERROR gh wrapper: cannot be checked (the check exited 1), so the instance does not know its App identity is in place\n");
});

test("A11-84: a child that cannot be started is an ERROR line, first line only, and the instance still starts", async () => {
  const said: string[] = [];
  await assert.doesNotReject(checkGhWrapperAtStart({ err: (line) => said.push(line), run: () => Promise.resolve({ status: null, error: new Error("spawn node ENOENT\nmore") }) }));
  assert.equal(said.join(""), "ERROR gh wrapper: cannot be checked (spawn node ENOENT), so the instance does not know its App identity is in place\n");
});

test("A11-282: the start-up child runs without holding this thread's loop, and its exit status is the check's", async () => {
  let turns = 0;
  const timer = setInterval(() => { turns += 1; }, 20);
  try {
    const ended = await runNodeProgram("setTimeout(() => process.exit(3), 600)", 30_000);
    assert.equal(ended.status, 3);
    assert.ok(turns >= 10, `the loop turned ${turns} times while the child ran: a synchronous spawn would have turned it none`);
  } finally {
    clearInterval(timer);
  }
});

test("A11-282: a start-up child ended by a signal is a failed check that says so, and a program that cannot be run is an answer and not a throw", async () => {
  const cut = await runNodeProgram("setTimeout(() => {}, 60_000)", 300);
  assert.equal(cut.status, null);
  assert.match(cut.error?.message ?? "", /ended by SIGTERM/);
});

test("the instance mints a worker terminal's code for its key only, and says why there is none when the terminal is not set", async () => {
  const port = await freePort();
  const made = board(port, {}, { mintTerminal: async () => ({ code: "123456" }) });
  const server = createServer((request, response) => { void made.handle(request, response); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  try {
    const wrong = await fetch(`http://127.0.0.1:${port}/api/terminal-pair`, { method: "POST", headers: { "x-ticket-token": "b".repeat(48) } });
    assert.equal(wrong.status, 401, "a request without the key is refused");
    const minted = await fetch(`http://127.0.0.1:${port}/api/terminal-pair`, { method: "POST", headers: { "x-ticket-token": KEY } });
    assert.deepEqual(await minted.json(), { code: "123456" });
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
  const unset = board();
  assert.deepEqual(await unset.api("POST", "/api/terminal-pair", {}), [200, { code: null, note: "tickets.terminal is not set" }]);
});

test("A11-129: /api/terminal-run says whether a worker link's terminal is a run's now, a run that has ended, or none the board holds", async () => {
  const served = board(4747, WRITER);
  served.store.set(queueWriter(served.store.get(), { id: "w1", request: "Show the requests", mode: "grill", placement: "auto", form: {} }, 1));
  served.store.set(markWriterRunning(markWriterStarting(served.store.get(), "w1", 2), "w1", "w1", "w1:p1"));
  const link = "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal";
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { link }), [200, { state: "live" }], "a waiting or working run's terminal is live");
  served.store.set(writerFailed(served.store.get(), "w1", "its agent exited: its herdr workspace is gone", 3));
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { link }), [200, { state: "ended", outcome: "failed", run: "w1", kind: "writer", reason: "its agent exited: its herdr workspace is gone" }]);
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { link: "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal" }), [200, { state: "unknown" }], "a terminal no run holds");
  assert.deepEqual(await served.api("POST", "/api/terminal-run", {}), [200, { state: "unknown" }], "a request that names no link holds none");
  const unset = board();
  assert.deepEqual(await unset.api("POST", "/api/terminal-run", { link }), [200, { state: "unknown" }], "a board with no terminal names none");
});

test("a new-ticket request is queued as a run of the writer and shown with its status, and is refused by name when it cannot be", async () => {
  const tracker = creating();
  const served = board(4747, WRITER, {}, tracker);
  const [status, writers] = await served.api("POST", "/api/writer", { request: "Show requests a person made", repo: "nbl-ui-netbox", priority: "high" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(writers.runs.map((r: any) => [r.request, r.mode, r.status, r.form]), [["Show requests a person made", "quick", "queued", { repo: "nbl-ui-netbox", priority: "high" }]]);
  assert.deepEqual(served.ticks, ["tick"], "the pool is woken to start it");
  await assert.rejects(served.api("POST", "/api/writer", { request: "" }), /a request is 1 to 8000 characters/);
  await assert.rejects(served.api("POST", "/api/writer", { request: "x".repeat(8001) }), /a request is 1 to 8000 characters/);
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", repo: "elsewhere" }), /repo must be one of nbl-ui-netbox, platform-monorepo, not elsewhere/);
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", priority: "hi" }), /priority must be one of urgent, high, medium, low, none, not hi/);
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", parent: "NBF-404" }), /no ticket NBF-404/);
  const [graceful] = await served.api("POST", "/api/writer", { request: "a", mode: "grill" }) as [number, unknown];
  assert.equal(graceful, 200, "grill is allowed with a terminal to open in");
});

test("A11-199: an auto request queues a run that places nothing, and a manual one queues the choices as given", async () => {
  assert.deepEqual(await placedBy({ placement: "auto" }), { placement: "auto", form: {}, mode: "quick" });
  assert.deepEqual(await placedBy({ placement: "manual", project: "Board", repo: "nbl-ui-netbox", goal: "Speed", priority: "none", parent: "NBF-1" }),
    { placement: "manual", form: { project: "Board", repo: "nbl-ui-netbox", goal: "Speed", priority: "none", parent: "NBF-1" }, mode: "quick" }, "'No priority' is a choice");
  assert.deepEqual(await placedBy({ placement: "manual", priority: "low", project: "" }), { placement: "manual", form: { priority: "low" }, mode: "quick" },
    "an empty field is not set, and the writer chooses it");
  assert.deepEqual(await placedBy({ placement: "manual" }), { placement: "manual", form: {}, mode: "quick" }, "manual with every choice unset is allowed");
});

test("A11-199: a body that names no placement is read as its choices imply, so a caller from before placement behaves as it did", async () => {
  assert.equal((await placedBy({})).placement, "auto");
  assert.deepEqual(await placedBy({ repo: "nbl-ui-netbox", priority: "high" }), { placement: "manual", form: { repo: "nbl-ui-netbox", priority: "high" }, mode: "quick" });
  assert.equal((await placedBy({ priority: "none" })).placement, "manual", "ui.html always sends a priority, even 'No priority', and that is a choice");
});

test("A11-199: a choice that is only spaces is not set, so an auto request naming one is not refused for it and a manual one leaves it to the writer", async () => {
  assert.deepEqual(await placedBy({ placement: "auto", project: "   ", goal: " " }), { placement: "auto", form: {}, mode: "quick" });
  assert.deepEqual(await placedBy({ placement: "manual", project: "  ", priority: "low" }), { placement: "manual", form: { priority: "low" }, mode: "quick" });
  assert.equal((await placedBy({ goal: "  " })).placement, "auto", "and with no placement it implies none");
});

test("A11-199: a placement that is not auto or manual is refused, and so is an auto request that names a choice", async () => {
  const served = board(4747, WRITER, {}, creating());
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", placement: "random" }), /placement must be "auto" or "manual"/);
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", placement: "Auto" }), /placement must be "auto" or "manual"/);
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", placement: null }), /placement must be "auto" or "manual"/);
  for (const choice of [{ project: "Board" }, { repo: "nbl-ui-netbox" }, { goal: "Speed" }, { priority: "none" }, { parent: "NBF-1" }]) {
    await assert.rejects(served.api("POST", "/api/writer", { request: "a", placement: "auto", ...choice }),
      /auto placement names no project, repository, goal, priority or parent: send placement manual to name them/, JSON.stringify(choice));
  }
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", placement: "manual", repo: "elsewhere" }), /repo must be one of nbl-ui-netbox, platform-monorepo, not elsewhere/, "manual checks each choice");
  await assert.rejects(served.api("POST", "/api/writer", { request: "a", placement: "manual", parent: "NBF-404" }), /no ticket NBF-404/);
  assert.deepEqual(served.store.get().writers ?? [], [], "a refused request queues nothing");
  assert.deepEqual(served.ticks, [], "and wakes nothing");
});

test("A11-443: POST /api/readiness scores the page's listed tickets through the board, once per description, and /api/config says whether the page asks; off, the model is never asked", async () => {
  const asked: string[] = [];
  const askReadiness = async (prompt: string) => { asked.push(prompt); return { status: 0, stdout: JSON.stringify({ result: '{"score": 15, "reasons": ["No acceptance criteria."]}' }), stderr: "" }; };
  const vague = () => createFakeTracker([{ ...ticket("NBF-1"), description: "Make the board nicer." }]);
  const on = board(4747, { readiness: true }, { askReadiness }, vague());
  await on.api("GET", "/api/tickets", {});
  const [, config] = await on.api("GET", "/api/config", {}) as [number, any];
  assert.equal(config.readiness, true);
  assert.deepEqual(await on.api("POST", "/api/readiness", { keys: ["NBF-1"] }), [200, { on: true, scores: { "NBF-1": { state: "pending" } } }]);
  await on.readiness.idle();
  assert.deepEqual(await on.api("POST", "/api/readiness", { keys: ["NBF-1"] }), [200, { on: true, scores: { "NBF-1": { state: "scored", score: 15, reasons: ["No acceptance criteria."], low: true } } }]);
  assert.equal(asked.length, 1);
  const off = board(4747, {}, { askReadiness }, vague());
  await off.api("GET", "/api/tickets", {});
  assert.equal(((await off.api("GET", "/api/config", {})) as [number, any])[1].readiness, false);
  assert.deepEqual(await off.api("POST", "/api/readiness", { keys: ["NBF-1"] }), [200, { on: false, scores: {} }]);
  assert.equal(asked.length, 1);
});
