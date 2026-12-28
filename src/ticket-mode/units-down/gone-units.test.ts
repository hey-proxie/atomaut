/** HEY-454: a board says which of its own host's failed units are gone, and says nothing of them when it could not read */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MONITORING_DIR } from "../../monitoring/journal.ts";
import { syncFailureAlerts } from "../failure-alerts/sweep.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { sayGoneUnits, UNIT_FAILED_MESSAGE_ID } from "./gone-units.ts";
import { failedSince, liveUnitsDownSeams } from "./live.ts";
import type { UnitsDownSeams } from "./own-host.types.ts";

const START = Date.parse("2026-12-23T06:00:00Z");
const TEN_MINUTES = 600_000;

/** A host whose journal holds `failed` failures and whose systemd answers from `shown`: a unit's load and active state. A test changes both as it goes, and `over` replaces some of its reads. */
function machine(over: Partial<UnitsDownSeams> = {}) {
  const state = {
    failed: new Map<string, number>(), shown: new Map<string, readonly [string, string]>(), said: [] as string[], asked: [] as (readonly string[])[],
    since: [] as number[], journalBroken: false, systemdBroken: false,
  };
  const seams: UnitsDownSeams = {
    host: "agents", platform: "linux", uid: 501, installedDir: "/home/alice/.config/systemd/user", prefix: "a11ign-",
    failures: async (sinceMs) => {
      state.since.push(sinceMs);
      if (state.journalBroken) throw new Error("No journal files were opened");
      return [...state.failed].map(([unit, time]) => JSON.stringify({ USER_UNIT: unit, __REALTIME_TIMESTAMP: String(time) })).join("\n");
    },
    systemctl: async (arguments_) => {
      if (arguments_[1] !== "show") return { status: 0, stdout: "", stderr: "" };
      state.asked.push(arguments_);
      if (state.systemdBroken) return { status: 1, stdout: "", stderr: "Failed to connect to bus" };
      const known = arguments_.slice(arguments_.indexOf("--") + 1).filter((name) => state.shown.has(name));
      const blocks = known.map((name) => `Id=${name}\nLoadState=${present(state.shown.get(name), "the load and active states of the unit")[0]}\nActiveState=${present(state.shown.get(name), "the load and active states of the unit")[1]}`);
      return { status: 0, stdout: blocks.join("\n\n"), stderr: "" };
    },
    journal: async () => "", read: () => null, portHost: { listeners: () => [], process: () => null },
    say: (line) => { state.said.push(line); },
    ...over,
  };
  return { state, seams };
}

function board(seams: UnitsDownSeams) {
  const clock = { at: START };
  const context = { settings: { stateDir: temporaryDirectory("gone-units-"), monitoring: null }, now: () => clock.at, calls: createCallLedger(() => clock.at), deps: { unitsDown: seams } } as never;
  const look = async (after = 0) => { clock.at += after; await sayGoneUnits(context); };
  return { clock, context, look };
}

const line = (at: number, units: readonly string[]): string => `units gone: ${JSON.stringify({ at, units })} level=info`;

const GONE = ["not-found", "inactive"] as const;

test("only a unit that is not found and inactive is said to be gone", async () => {
  const { state, seams } = machine();
  const units = { "gone.service": GONE, "held-failed.service": ["not-found", "failed"], "failed.service": ["loaded", "failed"], "stopped.service": ["loaded", "inactive"], "masked.service": ["masked", "inactive"], "bad.service": ["bad-setting", "inactive"] } as const;
  for (const [unit, shown] of Object.entries(units)) {
    state.failed.set(unit, 1);
    state.shown.set(unit, shown);
  }
  state.failed.set("unanswered.service", 1);

  await board(seams).look();

  assert.deepEqual(state.said, [line(START, ["gone.service"])]);
  assert.deepEqual(state.since, [START - 3 * 86_400_000]);
  assert.deepEqual(state.asked[0]?.slice(0, 4), ["--user", "show", "--property=Id,LoadState,ActiveState", "--"]);
});

/**
 * One entry of the journal, as `journalctl -o json` prints it.
 * @param unit what the entry names as its unit
 * @param time when, in the journal's microseconds
 */
const entry = (unit: unknown, time: number): string => JSON.stringify({ USER_UNIT: unit, __REALTIME_TIMESTAMP: String(time) });

test("an entry whose unit is no text is left out, and a unit's newest failure counts, whatever the journal's order", async () => {
  let entries = [entry("gone.service", 2), entry("gone.service", 1), entry(5, 3)];
  const { state, seams } = machine({ failures: async () => entries.join("\n") });
  state.shown.set("gone.service", GONE);
  const { look } = board(seams);

  await look();
  entries = [entry("gone.service", 2)];
  await look(TEN_MINUTES);

  assert.deepEqual(state.asked[0]?.slice(4), ["gone.service"]);
  assert.deepEqual(state.said, [line(START, ["gone.service"])]);
});

test("a second sweep while the first still reads does not look again", async () => {
  const { state, seams } = machine();
  const { look } = board(seams);

  await Promise.all([look(), look()]);

  assert.equal(state.since.length, 1);
});

test("this machine's board is given the journal of failures to read", () => {
  assert.equal(typeof liveUnitsDownSeams().failures, "function");
});

test("the journal is asked for the failures since the given time, and an answer that is an error throws", async () => {
  const asked: unknown[] = [];
  const answering = (status: number) => async (...call: unknown[]) => {
    asked.push(call);
    return { status, stdout: "entries", stderr: "No journal files were opened\n" };
  };

  assert.equal(await failedSince(START + 999, answering(0)), "entries");
  await assert.rejects(failedSince(START, answering(1)), { message: "journalctl exited 1: No journal files were opened" });
  const asking = ["--user", `MESSAGE_ID=${UNIT_FAILED_MESSAGE_ID}`, `--since=@${START / 1000}`, "-o", "json", "--output-fields=USER_UNIT", "--quiet", "--no-pager"];
  assert.deepEqual(asked[0], ["journalctl", asking, { timeoutMs: 10_000 }]);
});

test("a name that is no unit's is never passed on, and with no failure systemd is not asked", async () => {
  const { state, seams } = machine();
  state.failed.set("a b.service", 1);

  await board(seams).look();

  assert.deepEqual(state.asked, []);
  assert.deepEqual(state.said, [line(START, [])]);
});

test("a failed read of the journal or of systemd writes no line, and is said once until a read works", async () => {
  const { state, seams } = machine();
  const { look } = board(seams);
  state.failed.set("gone.service", 1);
  state.shown.set("gone.service", GONE);
  state.journalBroken = true;

  await look();
  await look();
  assert.deepEqual([state.said.length, state.since.length], [1, 1], "said at the first failed read, which is not asked again at once");
  await look(TEN_MINUTES);
  assert.deepEqual(state.said, ["units-gone: what became of this host's failed units could not be read: No journal files were opened"]);

  state.journalBroken = false;
  await look(TEN_MINUTES);
  state.systemdBroken = true;
  await look(TEN_MINUTES);
  await look(TEN_MINUTES);
  assert.deepEqual(state.said.slice(1), [line(START + 2 * TEN_MINUTES, ["gone.service"]), "units-gone: what became of this host's failed units could not be read: systemctl show exited 1: Failed to connect to bus"]);
});

test("the host is looked at every ten minutes, and a line is written only when what it says changes", async () => {
  const { state, seams } = machine();
  const { look } = board(seams);
  state.failed.set("gone.service", 1);
  state.shown.set("gone.service", GONE);

  await look();
  await look(TEN_MINUTES - 1);
  assert.equal(state.since.length, 1);
  await look(1);
  assert.equal(state.since.length, 2);
  assert.equal(state.said.length, 1);

  state.failed.set("gone.service", 2);
  await look(TEN_MINUTES);
  state.failed.clear();
  await look(TEN_MINUTES);
  assert.deepEqual(state.said, [line(START, ["gone.service"]), line(START + 2 * TEN_MINUTES, ["gone.service"]), line(START + 3 * TEN_MINUTES, [])]);
});

test("the line's time is from before the reads", async () => {
  const { state, seams } = machine();
  const { clock, look } = board({ ...seams, failures: async () => { clock.at += 5000; return ""; } });

  await look();

  assert.deepEqual(state.said, [line(START, [])]);
});

test("a board with no journal to ask, or not on Linux, says nothing", async () => {
  const unread = machine({ failures: undefined });
  const mac = machine({ platform: "darwin" });

  await board(unread.seams).look();
  await board(mac.seams).look();

  assert.deepEqual([unread.state.said, mac.state.said, mac.state.since], [[], [], []]);
});

test("the board's sweep says them", async () => {
  const { state, seams } = machine();

  await syncFailureAlerts(board(seams).context);

  assert.ok(state.said.includes(line(START, [])), state.said.join("\n"));
});

test("Vector marks the same journal entry as a unit that failed", () => {
  const rules = readFileSync(join(MONITORING_DIR, "vector", "vector.yaml.in"), "utf8");

  assert.ok(rules.includes(`if .MESSAGE_ID == "${UNIT_FAILED_MESSAGE_ID}" { event = "failed" }`));
});
