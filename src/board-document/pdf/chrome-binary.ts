/**
 * Where the Chrome or Chromium that prints the PDF is on this machine (#280).
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

import type { ChromeDependencies, NameLookup, PathCheck } from "./chrome-binary.types.ts";

/** The env var override, checked first so a runner with Chrome somewhere unusual never has to touch code. */
const CHROME_ENV_VAR = "BOARD_DOCUMENT_CHROME";

/** Every location this has actually needed to check, existsSync'd rather than executed. */
const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
];

/** Names to fall back to on PATH, in case a package manager put Chrome somewhere none of the above see. */
const CHROME_PATH_NAMES = ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium"];

/**
 * Resolve a real, existing Chrome/Chromium executable -- issue #280. This used to be a single hardcoded
 * macOS path (`/Applications/Google Chrome.app/...`), which is exactly the assumption this workflow
 * stopped being able to make the day it moved off a developer's laptop onto `ubuntu-latest`: every run
 * failed `spawnSync ... ENOENT`, a stack trace that names neither the missing browser nor what to do
 * about it -- "a verification that shares a failure mode with the action verifies nothing" applies here
 * to a PRECONDITION rather than a check, but the lesson is the same: name the cause, don't let the
 * OS report it as a generic failure to spawn.
 *
 * Every candidate is checked with `existsSync`, never executed speculatively, so a wrong guess costs one
 * stat call rather than a spawned, possibly-misbehaving process. The `which` fallback only runs if none
 * of the known paths hit, and only against a fixed, hardcoded list of names -- never a name built from
 * input, so there is nothing here for a shell to interpret unsafely.
 *
 * Injectable for the "not found" and "found on PATH" branches, which cannot be exercised
 * deterministically against this machine's REAL filesystem and PATH -- this Mac has the real Chrome
 * installed at the real candidate path, so a test asserting "not found" would have to delete it.
 * @param dependencies the stand-ins for the environment, for tests
 * @param dependencies.env the environment variables, process.env by default
 * @param dependencies.exists the function that says whether a path exists
 * @param dependencies.which the function that finds a name on PATH
 */
export function resolveChromeBinary(dependencies: ChromeDependencies = {}) {
  const environment = dependencies.env ?? process.env;
  const doesExist = dependencies.exists ?? existsSync;
  const which = dependencies.which ?? ((name) => spawnSync("which", [name], { encoding: "utf8" }).stdout?.trim() ?? "");
  const override = environment[CHROME_ENV_VAR];
  if (override) return checkedOverride(override, doesExist);
  const found = chromeCandidateOnDisk(doesExist) ?? chromeOnPath(which);
  if (found) return found;
  throw new Error("No Chrome or Chromium found. Checked the usual macOS and Linux install locations, plus "
    + `PATH for ${CHROME_PATH_NAMES.join(", ")}. Install one, or set ${CHROME_ENV_VAR} to its path.`);
}

/**
 * The override the environment names, which must exist: it is never silently replaced by the search.
 * @param override the path the environment variable names
 * @param doesExist the function that says whether a path exists
 */
function checkedOverride(override: string, doesExist: PathCheck) {
  if (!doesExist(override)) {
    throw new Error(`${CHROME_ENV_VAR}=${override} does not exist. Unset it to use the built-in search, `
      + "or point it at a real Chrome/Chromium executable.");
  }
  return override;
}

/**
 * The first fixed candidate path that exists, or undefined.
 * @param doesExist the function that says whether a path exists
 */
function chromeCandidateOnDisk(doesExist: PathCheck) {
  for (const candidate of CHROME_CANDIDATES) {
    if (doesExist(candidate)) return candidate;
  }
  return undefined;
}

/**
 * The first fixed name that PATH resolves to a binary, or undefined.
 * @param which the function that finds a name on PATH
 */
function chromeOnPath(which: NameLookup) {
  for (const name of CHROME_PATH_NAMES) {
    const found = which(name);
    if (found) return found;
  }
  return undefined;
}
