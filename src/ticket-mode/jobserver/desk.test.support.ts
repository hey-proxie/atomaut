/** A desk over a host that is made up: processes in runs the test names, and a clock and a state it moves. */
import assert from "node:assert/strict";
import { afterEach } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { Peaks } from "../host-pressure/peaks.ts";
import type { Sample } from "../host-pressure/sample.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import type { PressureState } from "../host-pressure/state.ts";
import { type Answer, type Ask, Desk } from "./desk.ts";
import { jobserverSocket } from "./socket.ts";

/** What the desk of a test reads, each field moved by the test itself. `dead` processes are gone. */
export type World = { sample: Sample; state: PressureState | null; runs: number; peaks: Peaks; now: number; units: Record<number, string>; services: Record<number, string>; dead: Set<number>; logged: string[] };

export const UNIT_A = "agent-org-run-HEY_1";
export const UNIT_B = "agent-org-run-HEY_2";

/** A calm host with two live runs: process 1 is in the first, process 2 in the second, and any other in none. */
const calmWorld = (): World => ({ sample: hostSample(), state: { state: "calm", why: "nothing is stalling", quiet: 0 }, runs: 2, peaks: {}, now: 1000, units: { 1: UNIT_A, 2: UNIT_B }, services: {}, dead: new Set(), logged: [] });

/** A desk on a {@link calmWorld}, and the world the test moves. */
export function madeUpDesk(): Readonly<{ desk: Desk; world: World }> {
  const world = calmWorld();
  return { desk: deskOn(world), world };
}

/** A desk that reads `world`, numbering its leases. */
function deskOn(world: World): Desk {
  return new Desk({
    look: () => ({ sample: world.sample, state: world.state, runs: world.runs }),
    peaks: () => world.peaks,
    unitOf: (pid) => world.units[pid] ?? null,
    serviceOf: (pid) => world.services[pid] ?? null,
    isAlive: (pid) => !world.dead.has(pid),
    now: () => world.now,
    newId: numbered(),
    log: (line) => world.logged.push(line),
  });
}

/** The ids of one desk's leases, in order. */
function numbered(): () => string {
  let made = 0;
  return () => `lease-${++made}`;
}

/** Put `ask` to `desk`, and give the answers it gives, in the order it gives them. */
export function asked(desk: Desk, ask: Partial<Ask> & Readonly<{ pid: number }>): Readonly<{ answers: Answer[]; withdraw: () => void }> {
  const answers: Answer[] = [];
  const pending = desk.acquire({ name: "suite", ...ask }, (answer) => answers.push(answer));
  return { answers, withdraw: pending.withdraw };
}

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** Call `close` after the test under way. */
export const closedAfter = (close: () => unknown): void => void closers.push(close);

/** A throwaway state directory whose socket can be listened on: a Unix socket's path is cut near 107 bytes, and the suite's own TMPDIR is longer than that. */
export const socketStateDir = (): string => tmpDir("ao-jobs-", "/tmp");

/** The socket of a fresh {@link socketStateDir}. */
export const socketPath = (): string => jobserverSocket(socketStateDir());

/** Wait, by short turns, until `holds`. */
export async function until(holds: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !holds(); turn++) await new Promise((done) => setTimeout(done, 2));
  assert.ok(holds());
}
