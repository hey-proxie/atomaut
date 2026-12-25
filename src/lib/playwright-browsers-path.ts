/**
 * no-token: none -- a pure function of the environment and the home it is given
 *
 * Where Playwright keeps its browsers (HEY-111, HEY-177). It is here, not in `install/programs/chromium.ts`, because `test-host.ts` needs it and may import nothing that
 * reaches `project-config.ts`, which `install/programs/chromium.ts` does through `install/paths.ts`.
 */
import { join } from "node:path";

type Environment = Readonly<Record<string, string | undefined>>;

/** The machine Playwright runs on: its `home`, its `platform`, and `playwrightCore`, the real path of the `playwright-core` package root that runs. */
export type PlaywrightMachine = Readonly<{ home: string; platform: NodeJS.Platform; playwrightCore: string }>;

/** The variables that name Playwright's folder, in the order Playwright's `getFromENV` reads them. */
const NAMING_VARIABLES = ["PLAYWRIGHT_BROWSERS_PATH", "npm_config_playwright_browsers_path", "npm_package_config_playwright_browsers_path"] as const;

/**
 * Where Playwright 1.65 keeps its browsers: the folder `env` names (`PLAYWRIGHT_BROWSERS_PATH`, else the two npm config spellings), `0` meaning `.local-browsers`
 * inside `machine.playwrightCore`; else its default for `machine.platform` under `machine.home`. PURE.
 * @param env the environment Playwright reads.
 * @param machine the machine Playwright runs on.
 * A relative named folder is returned as it is: Playwright resolves it against the working directory, which this function does not read.
 */
export function browsersPath(env: Environment, machine: PlaywrightMachine): string {
  const named = namedFolder(env);
  if (named === "0") return join(machine.playwrightCore, ".local-browsers");
  if (named !== undefined && named !== "") return named;
  return defaultFolder(env, machine);
}

/** The value of the first of `NAMING_VARIABLES` that `env` sets, an empty string included, as `getFromENV` stops at it; undefined when none is. */
export function namedFolder(environment: Environment): string | undefined {
  const name = NAMING_VARIABLES.find((variable) => environment[variable] !== undefined);
  return name === undefined ? undefined : environment[name];
}

/** Playwright's default folder on `machine` (its `home` and `platform`): under its cache root, which is `XDG_CACHE_HOME` of `env` on Linux, `LOCALAPPDATA` on Windows, and Library/Caches on macOS. */
function defaultFolder(environment: Environment, machine: PlaywrightMachine): string {
  const { home, platform } = machine;
  if (platform === "darwin") return join(home, "Library", "Caches", "ms-playwright");
  if (platform === "win32") return join(environment.LOCALAPPDATA || join(home, "AppData", "Local"), "ms-playwright");
  return join(environment.XDG_CACHE_HOME || join(home, ".cache"), "ms-playwright");
}
