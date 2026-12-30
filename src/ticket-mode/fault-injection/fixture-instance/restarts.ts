// @ts-check
/** module: the board's instances over one queue and one herdr, an update apart */
import { join } from "node:path";

import type { Herdr, QueueStore } from "../../pool/pool.ts";
import { createPool, herdrName } from "../../pool/pool.ts";
import type { FaultyHerdr } from "../fault-herdr.ts";
import type { InstanceSetup } from "../fixture-instance.types.ts";

/** What the herdr calls of an instance that is gone fail with, and what the write that ended it threw. */
const INSTANCE_GONE = "the instance was restarted by an update";

/** One instance of the board: whether its process is still running. A restart ends the old one for ever. */
class Life {
  #alive = true;

  get alive(): boolean {
    return this.#alive;
  }

  /** The instance's process is gone: from now on its writes to the queue are lost and its herdr calls fail. */
  end(): void {
    this.#alive = false;
  }
}

/**
 * The board's instances over one queue and one herdr, an update apart. The running one's pool is `pool()`. `restartOnStart(key)` arms the update's restart on the next `workspace create` of `key`'s: that call ends the instance, and from then
 * on its writes to the queue are lost and its herdr calls fail, as a process that has exited writes and calls nothing. The restart is said in the board's journal, so a line the dead instance's pending work writes after it is not read as the board's word on a run.
 * `restart()` starts the next version's instance and reconciles it.
 * @param setup the queue file (held in memory), the pool's dependencies (each instance's pool is made with them), the faulty herdr the instances share, and the throwaway directory the fixture's files are in
 */
export function instancesOf(setup: InstanceSetup) {
  const restartAt = restartStateOf();
  const poolOf = poolMakerOf(setup, restartAt);
  return {
    ...lifecycleOf(poolOf),
    restartOnStart: (key: string): void => { restartAt.set(herdrName(key)); },
  };
}

function restartStateOf() {
  let label: string | null = null;
  return {
    label: () => label,
    set: (next: string | null): void => { label = next; },
  };
}

function lifecycleOf(poolOf: PoolMaker) {
  let running = startInstance(poolOf, 1);
  return {
    pool: () => running.pool,
    life: () => running.life,
    restart: async (): Promise<void> => {
      running.life.end();
      running = startInstance(poolOf, running.version + 1);
      await running.pool.reconcile();
    },
  };
}

function startInstance(poolOf: PoolMaker, version: number) {
  const life = new Life();
  return { life, version, pool: poolOf(life, version) };
}

type PoolMaker = ReturnType<typeof poolMakerOf>;

function poolMakerOf({ queueFile, deps, herdr, dir }: InstanceSetup, restart: ReturnType<typeof restartStateOf>) {
  const storeOf = (life: Life): QueueStore => ({ get: queueFile.get, set: (next) => { if (life.alive) queueFile.set(next); } });
  return (life: Life, version: number) => createPool(storeOf(life), { ...deps, herdr: herdrOf(life, herdr, restart), hook: { ...deps.hook, bin: join(dir, `tool-${version}`, "src", "bin.ts") } });
}

function herdrOf(life: Life, herdr: FaultyHerdr, restart: ReturnType<typeof restartStateOf>): Herdr {
  return (herdrArguments) => {
    const label = restart.label();
    if (label !== null && herdrArguments.includes("create") && herdrArguments.includes(label)) {
      restart.set(null);
      endInstance(life);
    }
    if (!life.alive) throw new Error(INSTANCE_GONE);
    return herdr.run(herdrArguments);
  };
}

function endInstance(life: Life): void {
  life.end();
  process.stderr.write(`fault-injection: ${INSTANCE_GONE}; what that instance says after this is lost with it\n`);
}
