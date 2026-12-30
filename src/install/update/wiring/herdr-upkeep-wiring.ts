/** herdr's upkeep on this machine: the commands it runs, the files it reads and what it keeps between updates. */
import { dirname, join } from "node:path";

import { wantedIntegrations } from "../../herdr/herdr-integrations-wanted.ts";
import { runPluginAction } from "../../herdr/herdr-program.ts";
import type { HerdrNewest } from "../../herdr/herdr-program.types.ts";
import type { PluginReinstallDependencies } from "../../herdr-upkeep/herdr-upkeep.ts";
import { gitRemoteTags, herdrStatusPath, herdrUpkeep, readHerdrStatus, runHerdr, writeHerdrStatus } from "../../herdr-upkeep/herdr-upkeep.ts";
import { standingFacts, standingFactsPath } from "../../migration/standing-facts.ts";
import type { Environment } from "../../paths.types.ts";
import { findBun } from "../../programs/bun.ts";
import type { ServiceDependencies } from "../../service.ts";
import { reloadService, serviceState } from "../../service.ts";
import { herdrConfigDirectory } from "../../terminal.ts";
import type { UpdateDependencies } from "../index.types.ts";
import type { HerdrSeams } from "../wiring.types.ts";

/**
 * The production wiring of herdr's upkeep (A11-184): `herdr` is run as the person, the newest release tags are read with `git ls-remote`, the terminal's unit is rewritten and restarted through the
 * service manager, and the newest versions are written to `herdr-status.json` for `doctor`. `newestHerdr` is read before the update's lock, since it is an HTTP read. Exported so the wiring is tested
 * with stand-in services, a stand-in `herdr` and a stand-in git.
 * @param newestHerdr herdr's newest version, read before the lock
 * @param services the service manager, files and env the wiring runs on
 * @param seams a stand-in `herdr` or git for a test
 */
export function herdrWiring(newestHerdr: HerdrNewest, services: ServiceDependencies, seams: HerdrSeams = {}): Pick<UpdateDependencies, "herdr"> {
  const { env: environment, home } = services;
  return {
    herdr: () => herdrUpkeep({
      ...herdrPluginWiring(services, seams),
      integrations: () => wantedIntegrations(services),
      ...herdrRecordWiring(environment, home),
      newestHerdr,
    }),
  };
}

/**
 * What herdr's upkeep keeps between updates under `home`: its status file, and what it has said once; `environment` may name the tool home.
 * @param environment the environment, which may name the tool home
 * @param home the user's home folder
 */
const herdrRecordWiring = (environment: Environment, home: string) => ({
  standing: standingFacts(standingFactsPath(home)),
  lastStatus: () => readHerdrStatus(herdrStatusPath(environment, home)),
  writeStatus: (status: Parameters<typeof writeHerdrStatus>[1]) => writeHerdrStatus(herdrStatusPath(environment, home), status),
});

/**
 * What moving or reinstalling a herdr plugin runs on this machine: `herdr` as the person, `git ls-remote`, the bun found now, and the terminal's unit rewritten and restarted through the service manager. The update's
 * upkeep and `doctor --fix`'s reinstall of a plugin whose build is gone (A11-500) both run it.
 * @param services the service manager, files and env the wiring runs on
 * @param seams a stand-in `herdr` or git for a test
 */
export function herdrPluginWiring(services: ServiceDependencies, seams: HerdrSeams = {}): PluginReinstallDependencies {
  return {
    ...herdrCommandWiring(seams),
    ...herdrMachineWiring(services),
  };
}

function herdrCommandWiring(seams: HerdrSeams): Pick<PluginReinstallDependencies, "herdr" | "remoteTags" | "pluginAction"> {
  return {
    herdr: seams.herdr ?? runHerdr,
    remoteTags: seams.remoteTags ?? gitRemoteTags,
    pluginAction: seams.pluginAction ?? runPluginAction,
  };
}

function herdrMachineWiring(services: ServiceDependencies): Pick<PluginReinstallDependencies, "pluginsJson" | "bunDir" | "path" | "exists" | "terminalState" | "restartTerminal" | "now"> {
  const { env: environment, home } = services;
  return {
    pluginsJson: () => services.read(join(herdrConfigDirectory(environment, home), "plugins.json")),
    bunDir: () => bunFolder(services),
    path: environment.PATH ?? "/usr/bin:/bin",
    exists: services.exists,
    terminalState: () => serviceState("terminal", services),
    restartTerminal: () => reloadService("terminal", services),
    now: () => Date.now(),
  };
}

function bunFolder(services: ServiceDependencies): string | null {
  const bun = findBun(services.home, services.env.PATH, services.exists);
  return bun === null ? null : dirname(bun);
}
