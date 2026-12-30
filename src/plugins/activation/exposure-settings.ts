/**
 * Which host file says what the exposure is, for a process that is not the board.
 *
 * THE PROJECT'S HOST FILE MAY NAME NO EXPOSURE (A11-279). The tunnel's installed unit sets `ATOMAUT_HOST` to the project's host file, which names no exposure provider; only the instance's own host file says
 * `tailscale`. On 2026-10-25 the unit resolved `local` from the first and failed at boot ("local serves on loopback only"). So when `ATOMAUT_HOST`'s file names no exposure, the instance's host file is read
 * (the file the instance resolves without `ATOMAUT_HOST`: `host-file`, its unit's, else `<home>/host.json`) and its exposure is used. A host that names none in either still resolves `local`.
 *
 * TWO READERS ASK IT: the unit, through `hostExposure`, and the units' install, which ships no tunnel to a host that resolves `local` (HEY-296). Both must get one answer, so the choice is here. Each reads a
 * host file its own way: the install's does not load ticket mode's settings, which row mode must not reach.
 */
import { existsSync } from "node:fs";

import { hostFilePath, instanceHostFilePath } from "../../install/paths.ts";
import type { Environment } from "../index.types.ts";
import type { Named, SettingsReader } from "./exposure-settings.types.ts";


/** Whether a host file names an exposure provider, in the block of its `providers` or by the `tickets.serve` alias. PURE. */
const isExposureNamed = ({ providers }: Named): boolean => providers.blocks.exposure.from !== "default";

/**
 * What `read` makes of the host file that names this machine's exposure: the one `env` names (`ATOMAUT_HOST`), else the instance's when that one names none. `read` reads the host file its `env` resolves, and
 * REFUSES one it cannot read, naming it. `home` is where the instance's host file is looked for.
 * @param read reads the host file the environment resolves, and refuses one it cannot read
 * @param environment the environment the host file is named in, `ATOMAUT_HOST` among it
 * @param home where the instance's host file is looked for
 */
export function exposureSettings<Settings extends Named>(read: SettingsReader<Settings>, environment: Environment, home: string): Settings {
  const project = read(environment);
  return isExposureNamed(project) ? project : instanceSettings(read, environment, home) ?? project;
}

/**
 * What `read` makes of the instance's own host file, or null when it is the file `env` already resolves under `home`, there is no such file, or it names no exposure either. A file that is there and cannot be read or
 * is not valid REFUSES, as the project's does: it would otherwise read as "the instance names no exposure", and the tunnel would fail as `local` for a reason it does not say.
 * @param read reads the instance's host file, refusing one that is there and cannot be read
 * @param environment the environment the host file is named in, `ATOMAUT_HOST` among it
 * @param home where the instance's host file is looked for
 */
function instanceSettings<Settings extends Named>(read: SettingsReader<Settings>, environment: Environment, home: string): Settings | null {
  const path = instanceHostFilePath(environment, home);
  if (path === hostFilePath(environment, home) || !existsSync(path)) return null;
  const settings = read({ ...environment, ATOMAUT_HOST: path });
  return isExposureNamed(settings) ? settings : null;
}
