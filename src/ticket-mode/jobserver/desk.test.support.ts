/** A desk over a host that is made up: processes in runs the test names, and a clock and a state it moves. */
import assert from "node:assert/strict";
import { afterEach } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withPeak } from "../host-pressure/resource-use/peaks.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import type { AskedDesk, CloseLater, HoldsTest, MadeDesk, NextLeaseId, World } from "./desk.test.support.types.ts";
import { Desk } from "./desk.ts";
import type { DeskSeams } from "./desk.types.ts";
import type { Answer, Ask } from "./index.types.ts";
import { jobserverSocket } from "./socket.ts";

export const UNIT_A = "agent-org-run-HEY_1";
export const UNIT_B = "agent-org-run-HEY_2";

/** A calm host with two live runs: process 1 is in the first, process 2 in the second, and any other in none. */
const calmWorld = (): World => ({ sample: hostSample(), state: { state: "calm", why: "nothing is stalling", quiet: 0 }, runs: 2, peaks: {}, now: 1000, units: { 1: UNIT_A, 2: UNIT_B }, services: {}, dead: new Set(), logged: [], stopped: [] });

/** A desk on a {@link calmWorld}, and the world the test moves. */
export function madeUpDesk(): MadeDesk {
  const world = calmWorld();
  return { desk: deskOn(world), world };
}

/** A desk that reads `world`, numbering its leases. */
function deskOn(world: World): Desk {
  return new Desk({ ...readsOf(world), ...writesOf(world), newId: numbered(), log: (line) => {
    world.logged.push(line);
  } });
}

/** What the desk of `world` learns, and the stops it says. */
const writesOf = (world: World): Pick<DeskSeams, "learn" | "stopped" | "changed"> => ({
  learn: (keys, peak) => {
    let { peaks } = world;
    for (const key of keys) peaks = withPeak(peaks, key, peak);
    Object.assign(world, { peaks });
  },
  stopped: (unit, body) => {
    world.stopped.push([unit, body]);
  },
  changed: () => world.changed?.(),
});

/** What the desk of `world` reads of the host, its runs, its processes and its clock. */
function readsOf(world: World): Omit<DeskSeams, "newId" | "log" | "learn" | "stopped" | "changed"> {
  return {
    look: () => ({ sample: world.sample, state: world.state, runs: world.runs }),
    peaks: () => world.peaks,
    unitOf: (pid) => world.units[pid] ?? null,
    serviceOf: (pid) => world.services[pid] ?? null,
    isAlive: (pid) => !world.dead.has(pid),
    now: () => world.now,
    starts: () => world.starts ?? [],
    isFilled: (unit) => world.filled?.includes(unit) === true,
  };
}

/** The ids of one desk's leases, in order. */
function numbered(): NextLeaseId {
  let made = 0;
  return () => `lease-${++made}`;
}

/** Put `ask` to `desk`, and give the answers it gives, in the order it gives them. */
export function asked(desk: Desk, ask: Partial<Ask> & Pick<Ask, "pid">): AskedDesk {
  const answers: Answer[] = [];
  const pending = desk.acquire({ name: "suite", ...ask }, (answer) => {
    answers.push(answer);
  });
  return { answers, withdraw: pending.withdraw };
}

const closers: CloseLater[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) await close();
});

/** Call `close` after the test under way. */
export const closedAfter = (close: CloseLater): void => void closers.push(close);

/** A throwaway state directory whose socket can be listened on: a Unix socket's path is cut near 107 bytes, and the suite's own TMPDIR is longer than that. */
export const socketStateDirectory = (): string => temporaryDirectory("ao-jobs-", "/tmp");

/** The socket of a fresh {@link socketStateDirectory}. */
export const socketPath = (): string => jobserverSocket(socketStateDirectory());

/** Wait, by short turns, until `isMet` holds. */
export async function until(isMet: HoldsTest): Promise<void> {
  for (let turn = 0; turn < 500 && !isMet(); turn++) await new Promise((done) => setTimeout(done, 2));
  assert.ok(isMet());
}
