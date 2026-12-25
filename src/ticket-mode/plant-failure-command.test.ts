// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fake machine and a fake errors read; no program is started
/** HEY-412: `atomaut ticket:plant-failure` plants one failing user unit, sees it listed, and leaves nothing behind. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BoardUnreachable } from "../mcp/board-unreachable.ts";
import type { BoardClient } from "../mcp/board-client.ts";
import { main, type PlantDeps } from "./plant-failure-command.ts";

const UNIT = "atomaut-planted-failure-abc.service";
const START = 1_000_000_000_000;

/** What the fake errors read says at `elapsedMs` since the plant; it THROWS for a read that fails. */
type Read = (elapsedMs: number) => "listed" | "absent" | "other-unit";

type World = Readonly<{
  deps: PlantDeps;
  /** The last word of each launch: the program the unit runs. */
  ran: () => string[];
  launches: string[][];
  paths: string[];
}>;

/** Asserts that `argv` is refused, with no unit started and nothing asked of the board. */
async function assertRefused(argv: readonly string[]): Promise<void> {
  const here = world();
  const result = await main(argv, here.deps);
  assert.deepEqual([result.code, here.launches.length, here.paths.length], [2, 0, 0], argv.join(" "));
}

/** A machine whose clock only `wait` moves, and a board whose errors read is `read`. `refuses` names the programs systemd will not start, and `isInterrupted` says whether the command was asked to stop. */
function world({ read = () => "listed", refuses = () => false, isInterrupted = () => false }: { read?: Read; refuses?: (program: string, call: number) => boolean; isInterrupted?: () => boolean } = {}): World {
  let now = START;
  let plantedAt: number | null = null;
  const launches: string[][] = [];
  const paths: string[] = [];
  const board: BoardClient = {
    read: async (path) => {
      paths.push(path);
      const said = read(plantedAt === null ? 0 : now - plantedAt);
      const unit = said === "other-unit" ? "other.service" : UNIT;
      return { since: 0, errors: [], failedUnits: said === "absent" || plantedAt === null ? [] : [{ host: "h", unit, failed: 1, restarts: 0, last: "" }] };
    },
    send: async () => assert.fail("the command writes nothing to the board"),
  };
  const machine: PlantDeps["machine"] = {
    launch: async (args) => {
      launches.push([...args]);
      const program = args.at(-1) ?? "";
      if (refuses(program, launches.length)) throw new Error("Failed to connect to bus: No such file or directory");
      if (program === "/bin/false") plantedAt = now;
    },
    now: () => now,
    wait: async (ms) => { now += ms; },
  };
  return { deps: { machine, board: () => board, suffix: () => "abc", isInterrupted }, ran: () => launches.map((args) => args.at(-1) ?? ""), launches, paths };
}

test("HEY-412: a planted failure that shows: one oneshot that exits 1, its name and seconds printed, exit 0, then the same unit run successfully", async () => {
  const here = world({ read: (elapsed) => (elapsed >= 6_000 ? "listed" : "absent") });
  const result = await main([], here.deps);
  assert.deepEqual([result.code, result.refused], [0, undefined]);
  assert.equal(result.out, `planted ${UNIT}\nlisted as failed after 6 s\ncleared: the unit has since finished successfully`);
  assert.deepEqual(here.ran(), ["/bin/false", "/bin/true"]);
  const [failing, clearing] = here.launches;
  for (const args of [failing, clearing]) {
    for (const word of [`--unit=${UNIT}`, "--collect", "--property=Type=oneshot", "--property=TimeoutStartSec=30"]) assert.ok(args.includes(word), word);
  }
  assert.ok(failing.includes("--no-block"), "the failing run is not waited for, so its failure is no launch error");
  assert.ok(!clearing.includes("--no-block"), "the successful run is waited for");
  assert.match(here.paths.at(-1) ?? "", new RegExp(`^/api/monitoring/errors\\?since=\\d+&unit=${UNIT}$`));
});

test("HEY-412: an errors read that answers but never lists the unit is given 60 seconds, said so, exit 1, and the unit is still cleared", async () => {
  const here = world({ read: () => "other-unit" });
  const result = await main([], here.deps);
  assert.deepEqual([result.code, result.refused], [1, true]);
  assert.match(result.out, /not listed as failed within a minute\ncleared/);
  assert.equal(here.deps.machine.now() - START, 60_000);
  assert.deepEqual(here.ran(), ["/bin/false", "/bin/true"]);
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
  assert.deepEqual(here.ran(), ["/bin/false", "/bin/true"]);
});

test("HEY-412: a host with no systemd user units is named, exit 3, and nothing more is started", async () => {
  const here = world({ refuses: () => true });
  const result = await main([], here.deps);
  assert.equal(result.code, 3);
  assert.match(result.out, /no systemd user units to plant in: Failed to connect to bus/);
  assert.deepEqual(here.ran(), ["/bin/false"]);
});

test("HEY-412: a read that stops answering after the plant says nothing of the listing: exit 3, and the unit is cleared", async () => {
  const here = world({ read: (elapsed) => { if (elapsed > 0) throw new Error("the board went away"); return "absent"; } });
  const result = await main([], here.deps);
  assert.equal(result.code, 3);
  assert.match(result.out, /stopped answering: the board went away\ncleared/);
  assert.deepEqual(here.ran(), ["/bin/false", "/bin/true"]);
});

test("HEY-412: one read that fails is asked again", async () => {
  const here = world({ read: (elapsed) => { if (elapsed === 2_000) throw new Error("busy"); return elapsed >= 4_000 ? "listed" : "absent"; } });
  assert.equal((await main([], here.deps)).code, 0);
});

test("HEY-412: a successful run systemd refuses for a moment is tried again", async () => {
  const here = world({ refuses: (program, call) => program === "/bin/true" && call < 4 });
  const result = await main([], here.deps);
  assert.equal(result.code, 0);
  assert.deepEqual(here.ran(), ["/bin/false", "/bin/true", "/bin/true", "/bin/true"]);
});

test("HEY-412: a unit that cannot be cleared is said to be, and a listed failure then exits 1", async () => {
  const here = world({ refuses: (program) => program === "/bin/true" });
  const result = await main([], here.deps);
  assert.equal(result.code, 1);
  assert.match(result.out, /listed as failed after 0 s\nNOT cleared.*Failed to connect to bus/);
  assert.equal(here.ran().filter((program) => program === "/bin/true").length, 5);
});

test("HEY-412: a command asked to stop clears the unit before it ends", async () => {
  const here = world({ read: () => "absent", isInterrupted: () => true });
  const result = await main([], here.deps);
  assert.equal(result.code, 3);
  assert.match(result.out, /stopped before the failure was listed\ncleared/);
  assert.deepEqual(here.ran(), ["/bin/false", "/bin/true"]);
});

test("HEY-412: any argument starts no unit and asks the board nothing: exit 2", async () => {
  for (const argv of [["--json"], ["x.service"], ["--help"], [""]]) await assertRefused(argv);
});
