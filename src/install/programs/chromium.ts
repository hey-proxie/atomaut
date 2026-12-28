// @ts-check
import { spawnSync } from "node:child_process";
import { type Dirent, existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { browsersPath } from "../../lib/test-runs/playwright-browsers-path.ts";
import { TOOL_ROOT } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import type { BinarySearch, BrowserEntry, BuildReport, ChromiumProbe, ChromiumReport } from "./chromium.types.ts";

/** The two builds, by the names `playwright-core`'s `browsers.json` gives them. */
export const BUILDS = ["chromium", "chromium-headless-shell"] as const;
export type Build = (typeof BUILDS)[number];

/** The builds' labels, as doctor names them. */
export const BUILD_LABELS: Readonly<Record<Build, string>> = Object.freeze({ "chromium": "chromium", "chromium-headless-shell": "chromium headless shell" });

/** The `playwright-core` package this checkout installed. */
export const PLAYWRIGHT_CORE = join(TOOL_ROOT, "node_modules", "playwright-core");

/** The Playwright CLI this checkout installed, which the commands below run. */
export const PLAYWRIGHT_CLI = join(PLAYWRIGHT_CORE, "cli.js");

/** The command that installs both browsers, as the person who runs atomaut: no root. */
export const INSTALL_BROWSERS = `node ${PLAYWRIGHT_CLI} install chromium`;

/**
 * The command that installs the system libraries the browsers need. It runs as root, which the person does, never atomaut.
 * Onboard runs it only when it is root or `sudo -n` works.
 */
export const INSTALL_DEPS = `sudo node ${PLAYWRIGHT_CLI} install-deps chromium`;

/** The file names a browser's binary goes by, on each platform: the full browser's on macOS is inside its app bundle. */
const BINARY_NAMES = ["chrome", "chrome-headless-shell", "Google Chrome for Testing"];

/** How deep the browser's folder is searched for its binary. Playwright's layout is two folders down on Linux, and four inside an app bundle on macOS. */
const SEARCH_DEPTH = 4;

/**
 * Whether a build starts: its binary is here and it lacks no library. PURE.
 * The full browser and the headless shell are different programs, so each is checked by name: the shell can start where the full browser lacks libraries, and a machine is ready only when both start.
 * @param report the build's report from the probe
 */
export const isBuildStarting = (report: BuildReport): boolean => report.binary !== null && report.missing.length === 0;

/**
 * Whether any build lacks a system library, which only `install-deps` as root can add. PURE.
 * @param report the check's report on this machine
 * @param report.builds each build's report
 */
export const hasMissingLibraries = ({ builds }: ChromiumReport): boolean => builds.some((report) => report.missing.length > 0);

/**
 * What is wrong with the builds, one line each, with the command that fixes it. Empty when both start. A build with no binary is fixed by the browser install,
 * and one that lacks libraries by the library install, which the person runs as root. PURE.
 * @param report the check's report on this machine
 * @param report.builds each build's report
 * @param report.unchecked why the check could not run at all, or null when it ran
 */
export function chromiumProblems({ builds, unchecked }: ChromiumReport): string[] {
  if (unchecked !== null) return [`Chromium cannot be checked: ${unchecked}. Run atomaut update, which installs this checkout's dependencies.`];
  return builds.flatMap((report) => {
    const label = BUILD_LABELS[report.build];
    if (report.binary === null) return `${label} is not installed: run \`${INSTALL_BROWSERS}\``;
    if (report.missing.length > 0) return `${label} lacks ${report.missing.join(", ")}: run \`${INSTALL_DEPS}\``;
    return [];
  });
}

/**
 * The check on this machine, for doctor and onboard and for `ticket:capture`, which refuses when a build is missing.
 * @param environment the environment, which may name the browsers folder
 * @param home the home folder the browsers folder is looked for in
 * @param platform the operating system, which decides whether `ldd` is asked
 */
export function chromiumReport(environment: Environment = process.env, home: string = homedir(), platform: NodeJS.Platform = process.platform): ChromiumReport {
  return checkBuilds(defaultChromiumProbe(environment, home, platform));
}

/**
 * The real probe: the browsers folder on this machine, and `ldd` on Linux. Nothing is started.
 * On macOS there is no `ldd`, so a build is checked for its binary alone.
 * @param environment the environment, which may name the browsers folder
 * @param home the home folder the browsers folder is looked for in
 * @param platform the operating system, which decides whether `ldd` is asked
 */
export function defaultChromiumProbe(environment: Environment, home: string, platform: NodeJS.Platform): ChromiumProbe {
  const root = (): string => browsersPath(environment, { home, platform, playwrightCore: playwrightCoreRealPath() });
  return {
    binary: (build, revision) => findBinary(join(root(), `${build.replaceAll("-", "_")}-${revision}`), BINARY_NAMES),
    ldd: (binary) => lddOutput(binary, platform),
    browsersJson: installedBrowsersJson,
  };
}

function lddOutput(binary: string, platform: NodeJS.Platform): string | null {
  if (platform !== "linux") return null;
  const result = spawnSync("ldd", [binary], { encoding: "utf8" });
  if (result.error !== undefined) throw result.error;
  return `${result.stdout}${result.stderr}`;
}

function installedBrowsersJson(): string | null {
  const path = join(PLAYWRIGHT_CORE, "browsers.json");
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** The real path of `PLAYWRIGHT_CORE`, which is Playwright's own package root (its `__dirname`, the real path of a pnpm-linked package) and holds the browsers when `PLAYWRIGHT_BROWSERS_PATH` is `0`. */
function playwrightCoreRealPath(): string {
  return existsSync(PLAYWRIGHT_CORE) ? realpathSync(PLAYWRIGHT_CORE) : PLAYWRIGHT_CORE;
}

/** The first file named as one of `names` under `directory`, searched `depth` folders down, or null. Reads the disk. */
function findBinary(directory: string, names: readonly string[], depth = SEARCH_DEPTH): string | null {
  if (!existsSync(directory)) return null;
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const found = binaryAt(entry, { directory, names, depth });
    if (found !== null) return found;
  }
  return null;
}

/** The binary named as one of `names` that `entry` of `directory` is, or holds when it is a folder and `depth` allows, or null. */
function binaryAt(entry: Dirent, { directory, names, depth }: BinarySearch): string | null {
  const path = join(directory, entry.name);
  if (entry.isFile() && names.includes(entry.name)) return path;
  return entry.isDirectory() && depth > 0 ? findBinary(path, names, depth - 1) : null;
}

/**
 * Each build's report from the probe. PURE over the probe.
 * @param probe the machine's answers, injected so a test asks nothing of the machine
 */
export function checkBuilds(probe: ChromiumProbe): ChromiumReport {
  const json = probe.browsersJson();
  if (json === null) return { builds: [], unchecked: "playwright-core is not installed in this checkout" };
  return reportsOrUnchecked(probe, json);
}

/** The reports `probe` gives for the builds `json` names. A check that cannot finish is unchecked, never passed: a missing `ldd` or a damaged browsers file must not read as a working build. */
function reportsOrUnchecked(probe: ChromiumProbe, json: string): ChromiumReport {
  try {
    const revisions = browserRevisions(json);
    return { builds: BUILDS.map((build) => buildReport(probe, build, revisions[build])), unchecked: null };
  } catch (error) {
    return { builds: [], unchecked: `the check could not finish: ${(error as Error).message}` };
  }
}

function buildReport(probe: ChromiumProbe, build: Build, revision: string | undefined): BuildReport {
  const binary = revision === undefined ? null : probe.binary(build, revision);
  if (binary === null) return { build, binary, missing: [] };
  const ldd = probe.ldd(binary);
  return { build, binary, missing: ldd === null ? [] : missingLibraries(ldd) };
}

/**
 * The revision of each build in a `browsers.json` text, by build name. PURE.
 * @param json the text of the installed `browsers.json`
 */
export function browserRevisions(json: string): Partial<Record<Build, string>> {
  const browsers: BrowserEntry[] = JSON.parse(json).browsers ?? [];
  return Object.fromEntries(browsers.filter(({ name }) => (BUILDS as readonly string[]).includes(name)).map(({ name, revision }) => [name, revision]));
}

/** The shared libraries `ldd` says a binary lacks: each line that ends `=> not found`, by the library's name. PURE. */
export function missingLibraries(ldd: string): string[] {
  return ldd.split("\n").flatMap((line) => {
    const match = /^\s*(\S+)\s+=>\s+not found/.exec(line);
    return match === null ? [] : [match[1]];
  });
}
