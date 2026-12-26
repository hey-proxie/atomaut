/**
 * no-token: none -- a pure function of the environment and the home it is given
 *
 * Where Playwright keeps its browsers (HEY-111, HEY-177). It is here, not in `install/programs/chromium.ts`, because `test-host.ts` needs it and may import nothing that
 * reaches `project-config.ts`, which `install/programs/chromium.ts` does through `install/paths.ts`.
 */
import { join } from "node:path";
import type { Environment, PlaywrightMachine } from "./playwright-browsers-path.types.ts";

/** The variables that name Playwright's folder, in the order Playwright's `getFromENV` reads them. */
const NAMING_VARIABLES = ["PLAYWRIGHT_BROWSERS_PATH", "npm_config_playwright_browsers_path", "npm_package_config_playwright_browsers_path"] as const;

/**
 * Where Playwright 1.65 keeps its browsers: the folder `environment` names (`PLAYWRIGHT_BROWSERS_PATH`, else the two npm config spellings), `0` meaning `.local-browsers`
 * inside `machine.playwrightCore`; else its default for `machine.platform` under `machine.home`. PURE.
 * @param environment the environment Playwright reads.
 * @param machine the machine Playwright runs on.
 * A relative named folder is returned as it is: Playwright resolves it against the working directory, which this function does not read.
 */
export function browsersPath(environment: Environment, machine: PlaywrightMachine): string {
  const named = namedFolder(environment);
  if (named === "0") return join(machine.playwrightCore, ".local-browsers");
  if (named !== undefined && named !== "") return named;
  return defaultFolder(environment, machine);
}

/**
 * The value of the first of `NAMING_VARIABLES` that `environment` sets, an empty string included, as `getFromENV` stops at it; undefined when none is.
 * @param environment the environment Playwright reads.
 */
export function namedFolder(environment: Environment): string | undefined {
  const name = NAMING_VARIABLES.find((variable) => environment[variable] !== undefined);
  return name === undefined ? undefined : environment[name];
}

/**
 * Playwright's default folder on `machine` (its `home` and `platform`): under its cache root, which is `XDG_CACHE_HOME` of `environment` on Linux, `LOCALAPPDATA` on Windows, and Library/Caches on macOS.
 * @param environment the environment Playwright reads.
 * @param machine the machine Playwright runs on.
 */
function defaultFolder(environment: Environment, machine: PlaywrightMachine): string {
  const { home, platform } = machine;
  if (platform === "darwin") return join(home, "Library", "Caches", "ms-playwright");
  if (platform === "win32") return join(environment.LOCALAPPDATA || join(home, "AppData", "Local"), "ms-playwright");
  return join(environment.XDG_CACHE_HOME || join(home, ".cache"), "ms-playwright");
}
