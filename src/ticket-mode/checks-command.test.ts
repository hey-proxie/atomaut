// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the files are in a temporary directory; the one real process is `node` running `bin.ts ticket:checks`, which reads them
/** HEY-42: a run without the board key reads how a ticket's After-merge checks stand, `atomaut ticket:checks <KEY>`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { boardKeyPath } from "./remote-access/board-key.ts";
import { loopMinutesPath } from "./instance-health/loop-minutes.ts";
import { pageDrawsPath } from "./page-reports/page-draws-file.ts";
import { toolVerdict } from "./hook.ts";
import type { CheckRecord } from "./after-merge/checks.ts";
import { hourOf, NOW } from "./after-merge/loop-hour-fixture.ts";
import type { LoopReadings } from "./after-merge/loop-hour.types.ts";
import { main } from "./checks-command.ts";
import type { ChecksFixtureOptions, ChecksInstance } from "./checks-command.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const EVIDENCE = "13:40Z to 14:40Z; loop passed: highest 1-hour event-loop p99 62 ms at 14:04Z";

const closed: CheckRecord = { id: "A11-282#1", key: "A11-282", url: null, line: "a line", owner: null, runner: "board", listedAt: 1, state: "passed", result: EVIDENCE, closedBy: "board", closedAt: 2 };
const watching: CheckRecord = { id: "HEY-9#1", key: "HEY-9", url: null, line: "a line", owner: null, runner: "board", listedAt: 1, state: "open",
  observe: { spec: { kind: "loop-hour", pass: "present", windowMs: 7 * 86_400_000 }, from: 1, began: 1, undecided: "no live run for 12 minutes" } };

const lines = (values: readonly unknown[]): string => values.map((value) => `${JSON.stringify(value)}\n`).join("");

const NO_READINGS: LoopReadings = { minutes: [], draws: [] };

/**
 * A host whose state directory holds the records and readings given, and no board key.
 * @param options the check records the state directory holds, and the loop readings it holds
 */
function instance(options: ChecksFixtureOptions = {}): ChecksInstance {
  const { records = [], readings = NO_READINGS } = options;
  const directory = tmpDir("ticket-checks-");
  const state = join(directory, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  const checks = Object.fromEntries(records.map((check) => [check.id, check]));
  writeFileSync(join(state, "tickets", "after-merge-checks.json"), JSON.stringify({ checks }));
  writeFileSync(loopMinutesPath(state), lines(readings.minutes));
  writeFileSync(pageDrawsPath(state), lines(readings.draws));
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: directory }, stateDir: state }));
  return { host, state };
}

const ask = (host: string, ...commandArguments: string[]) => main(commandArguments, { ATOMAUT_TICKET_HOST: host }, NOW);

/** Every file under `directory`, with its bytes and its modification time. */
const snapshot = (directory: string): string[] => readdirSync(directory, { recursive: true, encoding: "utf8" }).toSorted(compareCodeUnits).flatMap((name) => {
  const stat = statSync(join(directory, name));
  return [stat.isFile() ? `${name} ${stat.mtimeMs} ${readFileSync(join(directory, name), "utf8")}` : name];
});

test("a run with no board key reads the verdict a check was closed with, and its quoted readings, and nothing is written", () => {
  const { host, state } = instance({ records: [closed] });
  assert.equal(existsSync(boardKeyPath(state)), false);
  const before = snapshot(state);
  assert.deepEqual(ask(host, "A11-282"), { code: 0, out: `A11-282#1: passed, run by board\nclosed by board: ${EVIDENCE}` });
  assert.deepEqual(snapshot(state), before);
});

test("a board that holds no record of an adopted check says so, and gives the verdict over the last hour with each reading", () => {
  const { out, code } = ask(instance({ readings: hourOf() }).host, "A11-282");
  assert.equal(code, 0);
  assert.match(out, /^A11-282#1: no record of it on this board\nover the last hour:\nverdict: passed\nhour: 13:40Z to 14:40Z\nloop half passed: highest 1-hour event-loop p99 30 ms at 14:40Z\nnavigation half passed: /);
  assert.match(out, /\n  Plugins: \/api\/config p99 10 ms$/);
});

test("an open watched check says what it watches for and why it is not decided", () => {
  assert.equal(ask(instance({ records: [watching] }).host, "HEY-9").out, "HEY-9#1: open, run by board\nwatching: decided hour of the event loop and page reads within 7 d\nnot decided: no live run for 12 minutes");
});

test("a check the board handed to an agent carries the verdict over the last hour, so that run can read it without the key", () => {
  const handed: CheckRecord = { ...watching, id: "A11-282#1", key: "A11-282", runner: "agent", handedOff: "the window of 7 d closed" };
  const { out } = ask(instance({ records: [handed], readings: hourOf() }).host, "A11-282");
  assert.match(out, /^A11-282#1: open, run by agent\nhanded to an agent: the window of 7 d closed\nover the last hour:\nverdict: passed\n/);
});

test("--json answers the key and each check's standing", () => {
  const answer = JSON.parse(ask(instance({ records: [closed] }).host, "A11-282", "--json").out);
  assert.deepEqual(answer, { key: "A11-282", checks: [{ id: "A11-282#1", state: "passed", runner: "board", result: EVIDENCE, closedBy: "board" }] });
  const unheld = JSON.parse(ask(instance().host, "A11-282", "--json").out);
  assert.deepEqual([unheld.checks[0].state, unheld.checks[0].verdict.why], ["no-record", "no live run for 60 minutes"]);
});

test("a ticket with no check, no ticket key given, and a host or file that cannot be read are each said", () => {
  const { host, state } = instance();
  assert.deepEqual(ask(host, "HEY-404"), { code: 0, out: "HEY-404: no After-merge check on this board" });
  assert.equal(ask(host).code, 2);
  assert.equal(ask("/nonexistent/host.json", "HEY-1").code, 1);
  writeFileSync(join(state, "tickets", "after-merge-checks.json"), "{ half");
  const broken = ask(host, "HEY-1");
  assert.deepEqual([broken.code, broken.refused], [1, true]);
  assert.match(broken.out, /^ticket:checks: /);
});

test("`atomaut ticket:checks` runs, and a worker's and a verifier run's hook let it through", () => {
  const { host } = instance({ records: [closed] });
  const ran = spawnSync(process.execPath, [BIN, "ticket:checks", "A11-282"], { encoding: "utf8", env: { ...process.env, ATOMAUT_TICKET_HOST: host } });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [0, `A11-282#1: passed, run by board\nclosed by board: ${EVIDENCE}\n`, ""]);
  for (const options of [{}, { writer: true }]) assert.equal(toolVerdict("Bash", { command: "atomaut ticket:checks A11-282 --json" }, options).code, 0);
});
