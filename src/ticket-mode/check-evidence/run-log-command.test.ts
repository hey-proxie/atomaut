/** HEY-613: a run with no `sqlite3` reads a ticket's run log, or one kind of event over every log, with `atomaut ticket:run-log`. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { openQueueFiles } from "../queue-store/files.ts";
import { main, runCommand } from "./run-log-command.ts";
import type { FixtureBoard, ZonedWork } from "./run-log-command.types.ts";

const CLI = new URL("../../commands/ticket-mode/run-log-cli.ts", import.meta.url);
const at = (time: string): number => Date.parse(time);

const QUEUED: RunEvent = { kind: "queued", model: "sonnet", effort: "medium", planFirst: false, at: at("2026-12-20T10:00:00Z") };
const FINISHED: RunEvent = { kind: "finished", outcome: "ready-pr", reason: "opened\nand \"waiting\"", at: at("2026-12-20T11:00:00Z") };
const ACCEPTED_WAKE: RunEvent = { kind: "wake", why: "finished", wait: "ciRun hey-proxie/atomaut#8812", accepted: true, at: at("2026-12-28T09:00:00Z") };
const REFUSED_WAKE: RunEvent = { kind: "wake", why: "late", wait: "fleetJob fj-12", pending: "fleetJob fj-12", accepted: false, refusal: "no pane", at: at("2026-12-26T09:00:00Z") };
const MERGED: RunEvent = { kind: "merged", url: "https://github.com/hey-proxie/atomaut/pull/1", commit: { unreadable: "the code host did not say which commit merged it" }, at: at("2026-12-29T09:00:00Z") };

/** Kept out of time order, by ticket and within HEY-43, so that the order printed is the command's. */
const LOGS: Queue["runLog"] = { "HEY-600": [ACCEPTED_WAKE], "HEY-43": [FINISHED, QUEUED], "HEY-601": [REFUSED_WAKE], "HEY-602": [MERGED] };

const LINE_QUEUED = "HEY-43 2026-12-20T10:00:00.000Z queued model=\"sonnet\" effort=\"medium\" planFirst=false";
const LINE_FINISHED = String.raw`HEY-43 2026-12-20T11:00:00.000Z finished outcome="ready-pr" reason="opened\nand \"waiting\""`;
const LINE_ACCEPTED = "HEY-600 2026-12-28T09:00:00.000Z wake why=\"finished\" wait=\"ciRun hey-proxie/atomaut#8812\" accepted=true";
const LINE_REFUSED = "HEY-601 2026-12-26T09:00:00.000Z wake why=\"late\" wait=\"fleetJob fj-12\" pending=\"fleetJob fj-12\" accepted=false refusal=\"no pane\"";

const WITH_LOGS: Partial<Queue> = { runLog: LOGS };

/** A board whose state is in its database, saved as the board saves it, and the host file that names it. It holds no board key, and the logs `kept` names. */
function board(kept: Partial<Queue> = WITH_LOGS): FixtureBoard {
  const directory = temporaryDirectory("ticket-run-log-");
  const state = join(directory, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  openQueueFiles({ path: join(state, "tickets", "queue.json"), max: 1, log: assert.fail }).save({ entries: [], max: 1, paused: false, ...kept });
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: directory }, stateDir: state }));
  return { host, state };
}

/** The command with `commandArguments`, for a run whose ticket host is `host` and whose `PATH` holds no program, `sqlite3` included. */
const runLog = (host: string, commandArguments: readonly string[]) => main(commandArguments, { ...process.env, PATH: "/nonexistent", ATOMAUT_TICKET_HOST: host });

/** Every file under `directory` with its bytes and time, but for the lock file SQLite shares between processes. */
const snapshot = (directory: string): string[] => readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((name) => !name.endsWith("-shm")).toSorted(compareCodeUnits).map((name) => {
  const stat = statSync(join(directory, name));
  return stat.isFile() ? `${name} ${stat.mtimeMs} ${readFileSync(join(directory, name), "latin1")}` : name;
});

test("HEY-613: a ticket's log is listed oldest first, one line an event with every field, and no file of the board changes", () => {
  const { host, state } = board();
  const before = snapshot(state);
  assert.deepEqual(runLog(host, ["HEY-43"]), { code: 0, out: `${LINE_QUEUED}\n${LINE_FINISHED}` });
  assert.deepEqual(snapshot(state), before);
});

test("HEY-613: one kind is found over every ticket, oldest first, and --since leaves out what is earlier and keeps its own instant", () => {
  const { host } = board();
  assert.deepEqual(runLog(host, ["--kind=wake"]), { code: 0, out: `${LINE_REFUSED}\n${LINE_ACCEPTED}` });
  assert.deepEqual(runLog(host, ["--kind=wake", "--since=2026-12-27T00:00:00Z"]), { code: 0, out: LINE_ACCEPTED });
  assert.deepEqual(runLog(host, ["--kind=wake", "--since=2026-12-28T09:00:00Z"]), { code: 0, out: LINE_ACCEPTED });
});

test("HEY-613: a --since with no zone is read as UTC, as the times printed are, on a host in another zone", () => {
  const { host } = board();
  inZone("America/New_York", () => {
    assert.deepEqual(runLog(host, ["--kind=wake", "--since=2026-12-28T09:00:00"]), { code: 0, out: LINE_ACCEPTED });
    assert.deepEqual(runLog(host, ["--kind=wake", "--since=2026-12-28T09:00:00.001"]), { code: 0, out: "no event matched" });
  });
});

/** Do `work` with `zone` as the process's time zone, and put back the one it had. */
function inZone(zone: string, work: ZonedWork): void {
  const before = process.env.TZ;
  try {
    process.env.TZ = zone;
    work();
  } finally {
    restoreZone(before);
  }
}

/** Put back `zone`, the time zone the process had. */
function restoreZone(zone: string | undefined): void {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
}

test("HEY-613: a key with a kind or a time filters that ticket's log alone", () => {
  const { host } = board();
  assert.deepEqual(runLog(host, ["HEY-43", "--kind=finished"]), { code: 0, out: LINE_FINISHED });
  assert.deepEqual(runLog(host, ["HEY-43", "--since=2026-12-20T10:30:00Z"]), { code: 0, out: LINE_FINISHED });
});

test("HEY-613: --json prints each event with its ticket and ISO time, and writes a fact the host did not say as null", () => {
  const { host } = board();
  const one = runLog(host, ["HEY-600", "--json"]);
  assert.deepEqual(JSON.parse(one.out), { events: [{ key: "HEY-600", at: "2026-12-28T09:00:00.000Z", kind: "wake", why: "finished", wait: "ciRun hey-proxie/atomaut#8812", accepted: true }] });
  assert.deepEqual(JSON.parse(runLog(host, ["HEY-602", "--json"]).out).events[0].commit, null);
  assert.match(runLog(host, ["HEY-602"]).out, / commit=null mergedAt=null$| commit=null$/);
});

test("HEY-613: a ticket with no log is said to have none, with a kind too, and exits 1", () => {
  const { host } = board();
  const none = { code: 1, out: "HEY-999: no run log on this board", refused: true };
  assert.deepEqual(runLog(host, ["HEY-999"]), none);
  assert.deepEqual(runLog(host, ["HEY-999", "--kind=wake", "--json"]), none);
});

test("HEY-613: a search with no match says so and exits 0, as JSON an empty list", () => {
  const { host } = board();
  assert.deepEqual(runLog(host, ["--kind=wake", "--since=2026-12-29T00:00:00Z"]), { code: 0, out: "no event matched" });
  assert.deepEqual(runLog(host, ["HEY-43", "--kind=wake"]), { code: 0, out: "no event matched" });
  assert.deepEqual(runLog(host, ["--kind=wake", "--since=2026-12-29", "--json"]), { code: 0, out: "{\"events\":[]}" });
});

/** The command of `host` refuses `commandArguments` with its usage. */
function assertRefusedWithUsage(host: string, commandArguments: readonly string[]): void {
  const refused = runLog(host, commandArguments);
  assert.deepEqual([refused.code, refused.refused], [2, true], commandArguments.join(" "));
  assert.match(refused.out, /^usage: atomaut ticket:run-log <KEY>/);
}

/** The command of `host` refuses `--since=` with the value `time`, and names it. */
function assertTimeRefused(host: string, time: string): void {
  const refused = runLog(host, ["--kind=wake", `--since=${time}`]);
  assert.equal(refused.code, 2, time);
  assert.ok(refused.out.includes(`not ${JSON.stringify(time)}`), time);
}

test("HEY-613: a board that keeps no log at all has no event of a kind, and none for a ticket", () => {
  const { host } = board({});
  assert.deepEqual(runLog(host, ["--kind=wake"]), { code: 0, out: "no event matched" });
  assert.equal(runLog(host, ["HEY-43"]).out, "HEY-43: no run log on this board");
});

test("HEY-613: a wrong call exits 2 with the usage", () => {
  const { host } = board();
  for (const commandArguments of [[], ["--since=2026-12-27T00:00:00Z"], ["--json"], ["HEY-1", "HEY-2"], ["HEY-1", "HEY-2", "--kind=wake"], ["HEY-43", "--kind"], ["HEY-43", "--since"], ["HEY-43", "--json=yes"], ["HEY-43", "-x"], ["--kind=wake", "--kind=round"]]) assertRefusedWithUsage(host, commandArguments);
});

test("HEY-613: an unknown kind lists the kinds a log holds, and a time that is not ISO is named", () => {
  const { host } = board();
  const kind = runLog(host, ["--kind=wakes"]);
  assert.equal(kind.code, 2);
  assert.match(kind.out, /unknown kind "wakes": a log holds queued, .*, wake, /);
  for (const time of ["yesterday", "12/27/2026", "Dec 27", "2026-13-01"]) assertTimeRefused(host, time);
});

test("HEY-613: a database, queue file or host file that cannot be read says why and exits 1, never an empty log", () => {
  const broken = board();
  rmSync(join(broken.state, "tickets", "board.db"));
  const noDatabase = runLog(broken.host, ["--kind=wake"]);
  assert.deepEqual([noDatabase.code, noDatabase.refused], [1, true]);
  assert.match(noDatabase.out, /^ticket:run-log: .*board\.db, which is not there/);
  writeFileSync(join(broken.state, "tickets", "queue.json"), "{ half");
  assert.match(runLog(broken.host, ["HEY-43"]).out, /^ticket:run-log: .*JSON/);
  rmSync(join(broken.state, "tickets", "queue.json"));
  const noQueue = runLog(broken.host, ["--kind=wake"]);
  assert.deepEqual([noQueue.code, noQueue.refused], [1, true]);
  assert.match(noQueue.out, /queue\.json is not there, so no run log was read/);
  const noHost = runLog("/nonexistent/host.json", ["HEY-43"]);
  assert.equal(noHost.code, 1);
  assert.match(noHost.out, /^ticket:run-log: .*\/nonexistent\/host\.json/);
});

test("HEY-613: the program prints events on stdout, a refusal on stderr, and refuses an unknown flag", async () => {
  const { host } = board();
  const run = (commandArguments: string[]) => inProcess(asProgram(CLI, commandArguments, runCommand), { ATOMAUT_TICKET_HOST: host });
  const found = await inProcess(asProgram(CLI, ["HEY-43"], () => import(CLI.href)), { ATOMAUT_TICKET_HOST: host });
  assert.deepEqual([found.status, found.stdout, found.stderr], [0, `${LINE_QUEUED}\n${LINE_FINISHED}\n`, ""]);
  const none = await run(["HEY-999"]);
  assert.deepEqual([none.status, none.stdout, none.stderr], [1, "", "HEY-999: no run log on this board\n"]);
  const typo = await run(["HEY-43", "--jsn"]);
  assert.deepEqual([typo.status, typo.stdout], [2, ""]);
  assert.match(typo.stderr, /atomaut ticket:run-log: unknown flag --jsn/);
});
