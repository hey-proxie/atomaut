// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fake machine and a fake errors read; no program is started
/** HEY-412: `atomaut ticket:plant-failure` plants one failing user unit, sees it listed, and leaves nothing behind. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BoardUnreachable } from "../mcp/board-unreachable.ts";
import type { BoardClient } from "../mcp/board-client.types.ts";
import { failsOnce, main, type PlantDeps } from "./plant-failure-command.ts";

const UNIT = "atomaut-planted-failure-abc.service";
const START = 1_000_000_000_000;

/** What the fake errors read says at `elapsedMs` since the plant; it THROWS for a read that fails. */
type Read = (elapsedMs: number) => "listed" | "absent" | "other-unit";

type World = Readonly<{
  deps: PlantDeps;
  launches: string[][];
  paths: string[];
  /** Each clean-up call, as its verb and the unit it names. */
  cleanUps: string[];
  isMarkLeft: () => boolean;
}>;

/** Asserts that `argv` is refused, with no unit started and nothing asked of the board. */
async function assertRefused(argv: readonly string[]): Promise<void> {
  const here = world();
  const result = await main(argv, here.deps);
  assert.deepEqual([result.code, here.launches.length, here.paths.length], [2, 0, 0], argv.join(" "));
}

/**
 * A machine whose clock only `wait` moves, and a board whose errors read is `read`. Its systemd refuses every launch when `refuses` is true, and finishes a planted unit's second run, which removes the
 * mark, at the first `wait` unless `isStuck`. It refuses each clean-up verb `refused` names.
 */
function world({ read = () => "listed", refuses = false, isStuck = false, refused = [] }: { read?: Read; refuses?: boolean; isStuck?: boolean; refused?: readonly string[] } = {}): World {
  let now = START;
  let plantedAt: number | null = null;
  let mark: string | null = null;
  let state = "inactive";
  const launches: string[][] = [];
  const paths: string[] = [];
  const cleanUps: string[] = [];
  const board: BoardClient = {
    read: async (path) => {
      paths.push(path);
      const said = read(plantedAt === null ? 0 : now - plantedAt);
      const unit = said === "other-unit" ? "other.service" : UNIT;
      return { since: 0, errors: [], failedUnits: said === "absent" || plantedAt === null ? [] : [{ host: "h", unit, failed: 1, restarts: 1, last: "" }] };
    },
    send: async () => assert.fail("the command writes nothing to the board"),
  };
  const ask = (verb: string, unit: string): void => {
    cleanUps.push(`${verb} ${unit}`);
    if (refused.includes(verb)) throw new Error(`${verb} was refused`);
  };
  const machine: PlantDeps["machine"] = {
    launch: async (args) => {
      launches.push([...args]);
      if (refuses) throw new Error("Failed to connect to bus: No such file or directory");
      plantedAt = now;
      mark = `/run/user/1/${UNIT}`;
      state = "activating";
    },
    now: () => now,
    wait: async (ms) => { now += ms; if (!isStuck) [mark, state] = [null, "inactive"]; },
    stop: async (unit) => { ask("stop", unit); state = "inactive"; },
    resetFailed: async (unit) => ask("reset-failed", unit),
    activeState: async (unit) => { ask("show", unit); return state; },
  };
  const deps = { machine, board: () => board, suffix: () => "abc", markerDir: "/run/user/1", isMarked: (marker: string) => marker === mark, removeMark: (marker: string) => { if (marker === mark) mark = null; } };
  return { deps, launches, paths, cleanUps, isMarkLeft: () => mark !== null };
}

test("HEY-412: a planted failure that shows: one oneshot that fails once, its name and seconds printed, exit 0, and the unit finished", async () => {
  const here = world({ read: (elapsed) => (elapsed >= 6_000 ? "listed" : "absent") });
  const result = await main([], here.deps);
  assert.deepEqual([result.code, result.refused], [0, undefined]);
  assert.equal(result.out, `planted ${UNIT}\nlisted as failed after 6 s\ncleared: the unit has since finished successfully`);
  assert.match(here.paths.at(-1) ?? "", new RegExp(`^/api/monitoring/errors\\?since=\\d+&unit=${UNIT}$`));
});

test("HEY-412: the one launch hands systemd both runs, so a command killed at any moment, even by SIGKILL, leaves the unit to finish successfully", async () => {
  const here = world();
  await main([], here.deps);
  assert.equal(here.launches.length, 1);
  const [args = []] = here.launches;
  for (const word of [`--unit=${UNIT}`, "--collect", "--no-block", "--property=Type=oneshot", "--property=TimeoutStartSec=30", "--property=Restart=on-failure"]) assert.ok(args.includes(word), word);
  assert.deepEqual(args.slice(-3), ["/bin/sh", "-c", failsOnce(`/run/user/1/${UNIT}`)]);
});

test("HEY-412: an errors read that answers but never lists the unit is given 60 seconds, said so, exit 1, and the unit is still cleared", async () => {
  const here = world({ read: () => "other-unit" });
  const result = await main([], here.deps);
  assert.deepEqual([result.code, result.refused], [1, true]);
  assert.match(result.out, /not listed as failed within a minute\ncleared/);
  assert.equal(here.deps.machine.now() - START, 60_000);
  assert.equal(here.launches.length, 1);
});

test("HEY-412: a failure listed only after the minute is not listed within it", async () => {
  const late = await main([], world({ read: (elapsed) => (elapsed > 60_000 ? "listed" : "absent") }).deps);
  assert.equal(late.code, 1);
  const onTime = await main([], world({ read: (elapsed) => (elapsed >= 60_000 ? "listed" : "absent") }).deps);
  assert.equal(onTime.code, 0);
});

test("HEY-412: a board that does not answer the errors read gets no plant, is named, exit 3", async () => {
  const here = world({ read: () => { throw new BoardUnreachable("the board is not answering"); } });
  const result = await main([], here.deps);
  assert.deepEqual([result.code, here.launches.length], [3, 0]);
  assert.match(result.out, /errors read did not answer, so nothing was planted: the board is not answering/);
  const unconfigured = await main([], { ...here.deps, board: () => { throw new Error("no board key"); } });
  assert.deepEqual([unconfigured.code, here.launches.length], [3, 0]);
  assert.match(unconfigured.out, /no board key/);
});

test("HEY-412: a read before the plant that fails once is asked again, and the plant is made", async () => {
  let reads = 0;
  const here = world({ read: () => { reads += 1; if (reads === 1) throw new Error("busy"); return "listed"; } });
  assert.equal((await main([], here.deps)).code, 0);
  assert.equal(here.launches.length, 1);
});

test("HEY-412: a host with no systemd user units is named, exit 3, and nothing more is started", async () => {
  const here = world({ refuses: true });
  const result = await main([], here.deps);
  assert.equal(result.code, 3);
  assert.match(result.out, /no systemd user units to plant in: Failed to connect to bus/);
  assert.equal(here.launches.length, 1);
});

test("HEY-412: a read that stops answering after the plant says nothing of the listing: exit 3, and the unit is cleared", async () => {
  const here = world({ read: (elapsed) => { if (elapsed > 0) throw new Error("the board went away"); return "absent"; } });
  const result = await main([], here.deps);
  assert.equal(result.code, 3);
  assert.match(result.out, /stopped answering: the board went away\ncleared/);
  assert.equal(here.launches.length, 1);
});

test("HEY-412: one read that fails is asked again", async () => {
  const here = world({ read: (elapsed) => { if (elapsed === 2_000) throw new Error("busy"); return elapsed >= 4_000 ? "listed" : "absent"; } });
  assert.equal((await main([], here.deps)).code, 0);
});

const EVERY_CLEAN_UP = [`stop ${UNIT}`, `reset-failed ${UNIT}`, `show ${UNIT}`];

test("HEY-412: a unit systemd finishes is left to it: no clean-up call", async () => {
  const here = world();
  await main([], here.deps);
  assert.deepEqual(here.cleanUps, []);
});

test("HEY-412: a late successful run is cleaned up after 10 s, said so, and exits 1, naming no unit but the planted one", async () => {
  const here = world({ isStuck: true });
  const result = await main([], here.deps);
  assert.deepEqual([result.code, result.refused], [1, true]);
  assert.match(result.out, /listed as failed after 0 s\nits successful run did not come within 10 s, so the command cleared the unit/);
  assert.equal(here.deps.machine.now() - START, 10_000);
  assert.deepEqual(here.cleanUps, EVERY_CLEAN_UP);
  assert.equal(here.isMarkLeft(), false);
});

test("HEY-412: a late run exits 1 even where the errors read had stopped answering", async () => {
  const here = world({ isStuck: true, read: (elapsed) => { if (elapsed > 0) throw new Error("gone"); return "absent"; } });
  assert.equal((await main([], here.deps)).code, 1);
});

test("HEY-412: systemd refusing to reset a unit it no longer holds is no failed clean-up", async () => {
  const here = world({ isStuck: true, refused: ["reset-failed"] });
  assert.match((await main([], here.deps)).out, /so the command cleared the unit/);
});

test("HEY-412: a refused clean-up says NOT cleared, names the unit and the command that clears it, and exits 1", async () => {
  const here = world({ isStuck: true, refused: ["stop", "reset-failed"] });
  const result = await main([], here.deps);
  assert.equal(result.code, 1);
  assert.ok(result.out.includes(`NOT cleared: its successful run did not come within 10 s, and clearing ${UNIT} failed (the unit is activating; stop was refused; reset-failed was refused).`), result.out);
  assert.ok(result.out.endsWith(`Clear it with: systemctl --user stop ${UNIT}; systemctl --user reset-failed ${UNIT}`), result.out);
  assert.deepEqual(here.cleanUps, EVERY_CLEAN_UP);
});

test("HEY-412: a clean-up whose state cannot be read is not called cleared", async () => {
  const here = world({ isStuck: true, refused: ["show"] });
  assert.match((await main([], here.deps)).out, /NOT cleared.*show was refused/);
});

test("HEY-412: any argument starts no unit and asks the board nothing: exit 2", async () => {
  for (const argv of [["--json"], ["x.service"], ["--help"], [""]]) await assertRefused(argv);
});
