// @ts-check
/**
 * Nothing reaches a real tracker, a real code host, a real account, the machine's services or its herdr.
 */
import { rmSync } from "node:fs";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { QueueStore } from "../pool/pool.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { ApiParts, BoardRuntime, FixtureOptions, HeldQueue, HoldParts, QueueHold, RuntimeParts } from "./fixture-instance.types.ts";
import { fixtureClock, fixtureSwitches } from "./fixture-instance/clock.ts";
import { fixtureFakes } from "./fixture-instance/fakes.ts";
import { passOf, sweepsOf } from "./fixture-instance/passes.ts";
import { poolDependenciesOf } from "./fixture-instance/pool-dependencies.ts";
import { instancesOf } from "./fixture-instance/restarts.ts";
import { fixtureFiles } from "./fixture-instance/throwaway-host.ts";
import { workersOf } from "./fixture-instance/workers.ts";

/** The model and effort every run of the fixture is queued with. */
const RUN_CHOICE = { model: "sonnet", effort: "high" } as const;

/** The model and effort a run queued with plan first is planned on. */
const PLAN_CHOICE = { model: "opus", effort: "max" } as const;

/**
 * The fixture instance: its board, its fakes, its faults, its clock and its scripted workers. The pool's git is refused, the throwaway clone answers that it is no repository when asked for its `origin`, and there is no fleet client. The clock's pass reads the board as a person would see it after that pass, so the reads it began and the sweeps due run within it.
 * @param options the keys the workers serve, how many runs may go at once, the tracker, if not the default fake, and whether the runs are planned first
 * @param options.keys the ticket keys the scripted workers serve
 * @param options.max how many runs may go at once, which is the number of keys by default
 * @param options.tracker the tracker the board reads in place of the default fake
 * @param options.planFirst whether the keys are queued to be planned first, on a host that plans
 */
export function fixtureInstance({ keys, max = keys.length, tracker: chosen, planFirst = false }: FixtureOptions) {
  const files = fixtureFiles(chosen, { isPlanning: planFirst });
  const clock = fixtureClock();
  const switches = fixtureSwitches();
  const fakes = fixtureFakes({ keys, chosen, files });
  const held = fixtureHold({ max, planFirst, fakes, clock });
  const runtime = fixtureRuntime({ files, clock, switches, fakes, queueFile: held.queueFile });
  return fixtureApi({ keys, files, clock, switches, fakes, held, runtime });
}

function fixtureHold({ max, planFirst, fakes, clock }: HoldParts): HeldQueue {
  const planned = planFirst ? { planFirst: { keys: new Set(fakes.queued.map(({ key }) => key)), choice: PLAN_CHOICE, batch: false } } : {};
  const hold: QueueHold = { current: resumeQueue(enqueue(emptyQueue(max), fakes.queued, { choice: RUN_CHOICE, now: clock.time.now, ...planned })) };
  const queueFile: QueueStore = { get: () => hold.current, set: (next) => { hold.current = next; } };
  const queueTickets = (tickets: readonly Ticket[]): void => {
    hold.current = enqueue(hold.current, tickets, { choice: RUN_CHOICE, now: clock.time.now });
  };
  const entry = (key: string) => hold.current.entries.find((one) => one.ticket.key === key);
  return { hold, queueFile, queueTickets, entry };
}

function fixtureRuntime({ files, clock, switches, fakes, queueFile }: RuntimeParts): BoardRuntime {
  const dependencies = poolDependenciesOf({ files, clock, switches, fakes });
  const instances = instancesOf({ queueFile, deps: dependencies, herdr: fakes.herdr, dir: files.dir });
  const sweepWhenDue = sweepsOf(clock.time, instances.pool);
  const pass = passOf({ advance: clock.advance, instances, sweepWhenDue, pulls: fakes.pulls });
  return { deps: dependencies, instances, pass };
}

function fixtureApi({ keys, files, clock, switches, fakes, held, runtime }: ApiParts) {
  const dispose = (): void => rmSync(files.dir, { recursive: true, force: true });
  return {
    dir: files.dir, settings: files.settings, source: runtime.deps.source, queue: () => held.hold.current, queueTickets: held.queueTickets, entry: held.entry, pool: runtime.instances.pool, pass: runtime.pass, restartOnStart: runtime.instances.restartOnStart, restart: runtime.instances.restart, ...workersOf({ keys, dir: files.dir, settings: files.settings, herdr: fakes.herdr, clock: clock.time, hold: held.hold }),
    writes: fakes.writes,
    herdr: fakes.herdr, tracker: fakes.tracker, codeHost: fakes.codeHost, pulls: fakes.pulls, calls: clock.calls, serviceStarts: fakes.serviceStarts, now: clock.now, dispose, [Symbol.dispose]: dispose,
    linearGoesDown: switches.linearGoesDown, linearComesBack: switches.linearComesBack,
    codeHostCannotRerunRuns: fakes.codeHostCannotRerunRuns,
  };
}

export type FixtureInstance = ReturnType<typeof fixtureInstance>;
