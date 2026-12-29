/**
 * The production wiring of `update`: the mirror, builds, services, queue, status, the doctor's repairs, herdr, the watchdog, the runs' slice and the conventions plugins, each read through the real modules. The modules of `wiring/` wire one part each; their `*Wiring` functions take stand-ins for the tests.
 */
import { homedir } from "node:os";

import type { HerdrNewest } from "../herdr/herdr-program.types.ts";
import { hostCheckHistoryPath, recordHostCheck } from "../host/host-check-history.ts";
import { hostInstallUpkeep } from "../host/host-install.ts";
import { hostSettings, readLiveRuns } from "../instance-queue.ts";
import { defaultServiceDependencies } from "../service.ts";
import { toolDirectory } from "../tool-copy/tool-versions.ts";
import type { UpdateDependencies } from "./index.types.ts";
import type { WiringFacts } from "./wiring.types.ts";
import { herdrWiring } from "./wiring/herdr-upkeep-wiring.ts";
import { mirrorDependencies } from "./wiring/mirror-and-builds.ts";
import { conventionsWiring, listenerWiring, runsSliceWiring, watchdogWiring } from "./wiring/service-upkeep.ts";
import { serviceDependencies } from "./wiring/services-and-queue.ts";
import { recordDependencies } from "./wiring/update-records.ts";

/**
 * The production wiring of the update: the real mirror, builds, services, queue and status. Corepack fetches the pinned pnpm the first time, and with no person at a prompt it must not ask.
 * The first update from a checkout seeds the mirror from the checkout's own remote; an install made in version folders has its mirror already.
 * @param upkeep what each enabled plugin keeps true
 * @param newestHerdr herdr's newest version, read before the lock
 */
export function defaultUpdateDependencies(upkeep: UpdateDependencies["upkeep"], newestHerdr: HerdrNewest): UpdateDependencies {
  process.env.COREPACK_ENABLE_DOWNLOAD_PROMPT = "0";
  const wired: WiringFacts = { home: homedir(), services: defaultServiceDependencies(), settings: hostSettings() };
  return {
    ...mirrorDependencies(wired),
    ...serviceDependencies(wired),
    ...recordDependencies(wired),
    ...upkeepDependencies(wired, upkeep, newestHerdr),
  };
}

function upkeepDependencies({ home, services, settings }: WiringFacts, upkeep: UpdateDependencies["upkeep"], newestHerdr: HerdrNewest): Pick<UpdateDependencies, "upkeep" | "conventions" | "herdr" | "watchdog" | "runsSlice" | "listener" | "restarts" | "hostInstall" | "hostCheckHistory" | "repair" | "out"> {
  return {
    upkeep,
    ...conventionsWiring(settings, home),
    ...herdrWiring(newestHerdr, services),
    ...watchdogWiring(services),
    ...runsSliceWiring(services),
    ...listenerWiring(services),
    ...hostDependencies(home),
  };
}

function hostDependencies(home: string): Pick<UpdateDependencies, "hostInstall" | "hostCheckHistory" | "repair" | "out"> {
  const tool = toolDirectory(process.env, home);
  return {
    hostInstall: () => hostInstallUpkeep(tool),
    hostCheckHistory: (move) => recordHostCheck({ tool, path: hostCheckHistoryPath(process.env, home), move }),
    repair: doctorRepairWiring(),
    out: console,
  };
}

/**
 * The production wiring of the update's repairs (A11-500): the doctor's own rows and repairs, read as `atomaut doctor` reads them. The doctor's modules are loaded only when the repairs run, so the move is not slowed by
 * its imports. A queue that cannot be read is taken as live, as `doctor --fix` takes it, so a restart waits.
 */
function doctorRepairWiring(): UpdateDependencies["repair"] {
  return {
    diagnose: async () => {
      const { defaultDoctorDependencies } = await import("../doctor/machine-dependencies.ts");
      const { diagnose } = await import("../doctor/diagnose.ts");
      return diagnose(defaultDoctorDependencies());
    },
    runsLive: () => (readLiveRuns() ?? 1) > 0,
  };
}
