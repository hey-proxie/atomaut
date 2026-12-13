import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../plugins/contracts/code-host.ts";
import { boardDependencySweep } from "./dependency-updates/board.ts";
import { emptyQueue, writerEnded } from "./queue.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "./settings.ts";
import type { Ticket } from "./source.ts";
import { unroutedWaitSweep } from "./unrouted-waits/sweep.ts";
import { waitsPathOf } from "./unrouted-waits/state.ts";
import { HOUR_MS, watchdogPath, writeRecord } from "./watchdog-record.ts";

const MINUTE = 60_000;
/** The start of a whole hour. */
const HOUR = Date.parse("2026-12-01T12:00:00Z");
const REPO = "acme/widgets";
const A11IGN = /A11-\d|a11ign\//;

/** A finished run whose reviewer posted no verdict: an unrouted wait once it has stood long enough. */
const unposted = { ticket: { key: "ENG-10" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "widgets", url: `https://github.com/${REPO}/pull/1` }] }, verdictNotPosted: "verdict not posted" } as unknown as Entry;

/** The board's two sweeps, with `settings`, over a project that is not a11ign's, with a Dependabot major open, three watchdog restarts in an hour and a wait nothing routes: everything that asks for a ticket (HEY-8). Its `ticks` are the first sight of the wait, then an hour on, when it has stood long enough to fire. */
function board(settings: Partial<TicketSettings>) {
  const stateDir = tmpDir("no-a11ign-");
  mkdirSync(join(stateDir, "tickets"), { recursive: true });
  const queuePath = join(stateDir, "tickets", "queue.json");
  const restarts = [5, 15, 25].map((minute) => ({ at: HOUR + minute * MINUTE, reason: "no-fill" as const, detail: "no fill" }));
  writeRecord(watchdogPath(stateDir), { count: restarts.length, restarts, unansweredSince: null });
  const host = createFakeCodeHost("fake-worker");
  host.seedPull(REPO, 9, { dependency: { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "dependabot/npm_and_yarn/x/y-2.0.0", author: DEPENDENCY_PULL_AUTHOR } });
  let queue: Queue = { ...emptyQueue(2), paused: false, entries: [unposted] };
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const reads: string[] = [];
  const clock = { at: HOUR + 40 * MINUTE };
  const source = {
    read: async (key: string): Promise<Ticket | null> => { reads.push(key); return { key, title: key, team: "ENG" } as Ticket; },
    comment: async () => {},
  };
  const waits = unroutedWaitSweep({
    store, source, fixRunning: async () => "running", statePath: waitsPathOf(queuePath), dependencyPath: join(stateDir, "tickets", "dependency-tickets.json"), unanswered: () => [], now: () => clock.at, log: () => {},
  });
  const dependency = boardDependencySweep({
    settings: { clones: {}, stateDir, writer: { model: "opus", effort: "high" }, ...settings } as unknown as TicketSettings, source: source as never, codeHost: host, store, queuePath, repositories: () => [REPO],
    choice: () => ({ model: "sonnet", effort: "medium" }), queueTickets: () => {}, wake: () => {}, now: () => clock.at, moreRequests: waits.requests,
  });
  const ticks = async (): Promise<void> => {
    await waits.sweep();
    clock.at += HOUR_MS;
    await waits.sweep();
    await dependency();
  };
  const writers = () => store.get().writers ?? [];
  const finishWriters = () => writers().forEach(({ id }, index) => store.set(writerEnded(store.get(), id, { tickets: [{ key: `ENG-${20 + index}`, url: "https://linear.app/x/ticket", inPick: true }] }, clock.at)));
  return { reads, ticks, dependency, writers, finishWriters };
}

/** What was written to `process.stderr` during `run`: the board's sweep logs there. */
async function said(run: () => Promise<void>): Promise<string> {
  const written: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
  await run().finally(() => { process.stderr.write = write; });
  return written.join("");
}

test("HEY-8: with tickets.dependencyEpic and tickets.toolRepository unset, the board reads no ticket, asks the writer for nothing and names no a11ign ticket or repository", async () => {
  const rig = board({});
  const log = await said(async () => {
    await rig.ticks();
    await rig.dependency();
  });
  assert.deepEqual(rig.reads, [], "no ticket stands in for the unset epic");
  assert.deepEqual(rig.writers(), []);
  assert.equal(log.match(/tickets\.dependencyEpic is not set, so no board ticket is asked for/g)?.length, 1, "said once over two sweeps");
  assert.doesNotMatch(log, A11IGN);
});

test("HEY-8: with both set, every request the board makes is filed in the epic's team and names no a11ign ticket or repository", async () => {
  const rig = board({ dependencyEpic: "ENG-1", toolRepository: "acme/agent-org" });
  const requests: string[] = [];
  await said(async () => {
    await rig.ticks();
    rig.finishWriters();
    await rig.dependency();
    requests.push(...rig.writers().map(({ request }) => request));
  });
  for (const asked of [/a Dependabot major update/, /the watchdog restarted 3 times/, /a kind of wait on a person that nothing routes/]) assert.equal(requests.filter((text) => asked.test(text)).length, 1, String(asked));
  for (const text of requests) {
    assert.match(text, /\*\*Team:\*\* `ENG`/);
    assert.doesNotMatch(text, A11IGN);
  }
  assert.deepEqual(rig.reads.filter((key) => !/^ENG-2\d$/.test(key)), ["ENG-1", "ENG-1"], "beside the tickets its own writer runs made, the only ticket read is the project's own epic, once a sweep");
});

/** The row path's four answers about the tool's repository, as a process serving the project `declaration` declares gives them. The process serves a copy of the fixture project, whose roles, vocabulary and units the row path also reads as it loads. */
function rowPathOf(declaration: Record<string, unknown>): Record<string, unknown> {
  const dir = tmpDir("no-a11ign-project-");
  cpSync(fileURLToPath(new URL("../packaging/fixtures/project-tree/", import.meta.url)), dir, { recursive: true });
  const fixture = JSON.parse(readFileSync(join(dir, ".agent-org", "project.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(join(dir, ".agent-org", "project.json"), JSON.stringify({ ...fixture, ...declaration }));
  const host = join(dir, ".agent-org", "host.json");
  writeFileSync(host, readFileSync(host, "utf8").replaceAll("@@PROJECT@@", dir));
  const module = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);
  const script = `
    const { declaredRepo, homeProjectDeclaration } = await import(${module("../project-config.ts")});
    const { ORG_TRACKER_REPO, rowTracker } = await import(${module("../row-tracker.ts")});
    const { productRegionsOf } = await import(${module("../work-gate/causes/rows-offer.ts")});
    const { ROW_SCOPE, default: rowCalls } = await import(${module("../decision-run/classes/row-call-count-signal.ts")});
    const { refOf } = await import(${module("../decision-run/classes/ready-queue-empty.ts")});
    const declaration = homeProjectDeclaration();
    console.log(JSON.stringify({
      declared: [declaredRepo("tracker", "agent-org"), declaredRepo("code", "agent-org")],
      constants: [ORG_TRACKER_REPO, ROW_SCOPE],
      orgRowTracker: rowTracker(["agent-org:src/x.ts"], declaration, declaration.tracker).tracker.key,
      productPaths: productRegionsOf(declaration),
      actions: rowCalls.actionsFor({ answer: "one-unit", text: "One unit." }, { causeKey: "row-call-count-signal/7", prompt: "" }).map(({ item }) => item.scope),
      mention: refOf("agent-org#7")?.scope ?? null,
    }));
  `;
  const env = { ...process.env, AGENT_ORG_HOST: host, AGENT_ORG_TICKET: "" };
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env, cwd: dir })) as Record<string, unknown>;
}

const BOARD = { owner: "acme", number: 1 };
const releasable = (repo: string) => ({ repo, release: { kind: "tag" }, releasablePaths: ["src/"] });

test("HEY-8: a project that declares no agent-org entry gives the row path no tool repository, and nothing of a11ign's stands in for it", () => {
  const answers = rowPathOf({ tracker: [{ key: "", repo: REPO, board: BOARD }], code: [{ key: "", repo: REPO }], dora: [releasable(REPO)] });
  assert.deepEqual(answers, { declared: [null, null], constants: [null, null], orgRowTracker: "", productPaths: [{ key: "", paths: ["src/"] }], actions: [], mention: null });
});

test("HEY-8: a project that declares its own agent-org entries gives the row path those, never a11ign's (the positive control)", () => {
  const tool = "acme/agent-org";
  const answers = rowPathOf({
    tracker: [{ key: "", repo: REPO, board: BOARD }, { key: "agent-org", repo: tool, board: { owner: "acme", number: 2 } }],
    code: [{ key: "", repo: REPO }, { key: "agent-org", repo: tool }], dora: [releasable(REPO), releasable(tool)],
  });
  assert.deepEqual(answers, { declared: [tool, tool], constants: [tool, tool], orgRowTracker: "agent-org", productPaths: [{ key: "", paths: ["src/"] }], actions: [tool], mention: tool });
});
