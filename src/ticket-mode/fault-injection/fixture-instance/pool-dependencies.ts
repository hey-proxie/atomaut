// @ts-check
/** module: what the fixture's pool is made with: the fakes and the clock in place of everything outside */
import { join } from "node:path";

import { FleetClientAbsentError } from "../../fleet-boxes/read.ts";
import type { PoolDependencies } from "../../pool/pool-seams.types.ts";
import type { DrainStore } from "../../pool-start/pool-drain.types.ts";
import { faultyTracker } from "../fault-tracker.ts";
import type { PoolParts } from "../fixture-instance.types.ts";

export function poolDependenciesOf({ files, clock, switches, fakes }: PoolParts): PoolDependencies {
  return {
    settings: files.settings, source: faultyTracker(fakes.source, switches.linearDown, clock.calls), codeHost: fakes.codeHost, hook: { node: "/fixture/node", bin: join(files.dir, "tool", "src", "bin.ts") }, herdr: fakes.herdr.run, hostFile: files.hostPath, now: clock.now,
    load: () => ({ load: 1, cores: 8 }), transcriptsRoot: join(files.dir, "transcripts"), pluginRecord: join(files.dir, "no-plugin-record.json"), wait: async () => {},
    herdrService: { registered: () => true, start: () => { fakes.serviceStarts.push(clock.time.now); } },
    git: async (_cwd, gitArguments) => { throw new Error(`the fixture runs no git (git ${gitArguments.join(" ")})`); },
    originRun: async () => ({ status: 128, stdout: "" }), fleetStatus: async () => { throw new FleetClientAbsentError("the fixture has no fleet client"); }, fleetTrial: async () => { throw new FleetClientAbsentError("the fixture has no fleet client"); },
    restartReads: fakes.herdr.restartReads, calls: clock.calls, paneEnv: (pane) => fakes.herdr.envs.get(pane) ?? null, drain: memoryDrain(), startUpdate: () => {},
  };
}

/** The update drain, held in memory: no update is draining unless a scenario writes one. */
function memoryDrain(): DrainStore {
  let current: ReturnType<DrainStore["read"]> = { kind: "none" };
  return { read: () => current, write: (record) => { current = { kind: "draining", record }; } };
}
