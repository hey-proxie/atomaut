/**
 * Imports only `node:` modules, because `host-units.ts` resolves the project when it is imported and refuses a host with none declared, and this check must be askable without one.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "../host-units/host-drift-findings-and-notes/index.types.ts";
import type { PnpmDriftOptions, PnpmVersionReader, PnpmVersionRun } from "./host-pnpm.types.ts";

/**
 * IS `pnpm` ON THE PATH, AND IS IT THE ONE THE PROJECT DECLARES?
 * A unit can be current, enabled and active while the program its `ExecStartPre` names is not on the PATH, so the unit checks cannot see this.
 *
 * ASKED OF THE PATH THIS PROCESS HOLDS, because the tick runs the gate (and so this file) under the unit's declared PATH and a person
 * runs `host:check` under theirs: the two readings disagree exactly when a unit's PATH lacks the directory `pnpm` lives in.
 *
 * A PROJECT THAT DECLARES NO pnpm IS NOT ASKED. An unreadable `package.json` is not "declares none" either, but it is
 * `missingUnitPrograms`'s kind of finding and is not repeated here.
 * CHECKS AND CANNOT FIX: `host:install` installs units, never programs.
 * @param deps the inputs: the PATH to search, the project this host serves, and the readers and the version check
 * @param deps.path the PATH to search for pnpm, colon-separated
 * @param deps.repoRoot the project this host serves, which this leaf does not resolve itself
 * @param deps.read reads the project's package.json
 * @param deps.exists tells whether a candidate pnpm file is there
 * @param deps.version runs a found pnpm and returns its version
 */
export function pnpmDrift({ path = process.env.PATH ?? "", repoRoot, read = readFileSync, exists = existsSync,
  version = installedPnpmVersion }: PnpmDriftOptions): Finding[] {
  const wanted = declaredPnpmVersion(repoRoot, read);
  if (wanted === null) return [];
  const found = findPnpm(path, exists);
  if (found === undefined) return [notOnPathFinding(path, wanted)];
  return versionFindings(found, wanted, version);
}

function findPnpm(path: string, exists: typeof existsSync): string | undefined {
  return path.split(":").filter(Boolean).map((directory) => join(directory, "pnpm")).find((candidate) => exists(candidate));
}

function notOnPathFinding(path: string, wanted: string): Finding {
  return { unit: "pnpm", problem: "NOT ON THE PATH", hostProgram: true,
    detail: `no \`pnpm\` in ${path === "" ? "an empty PATH" : `PATH=${path}`}, and package.json declares \`pnpm@${wanted}\`, `
      + `so \`pnpm run primary:update\` and every other \`pnpm run\` remedy fails here. ${installHint(wanted)}` };
}

function versionFindings(found: string, wanted: string, version: PnpmVersionReader): Finding[] {
  const running = runningVersion(found, version);
  if ("error" in running) return [failsToRunFinding(found, running.error, wanted)];
  return running.version === wanted ? [] : [versionDiffersFinding(found, running.version, wanted)];
}

function runningVersion(found: string, version: PnpmVersionReader): PnpmVersionRun {
  try {
    return { version: version(found).trim() };
  } catch (error) {
    return { error };
  }
}

function failsToRunFinding(found: string, cause: unknown, wanted: string): Finding {
  return { unit: "pnpm", problem: "DOES NOT RUN", hostProgram: true,
    detail: `${found} is on the PATH and \`${found} --version\` failed (${(cause as Error).message}), so its version `
      + `is UNKNOWN rather than wrong. ${installHint(wanted)}` };
}

function versionDiffersFinding(found: string, has: string, wanted: string): Finding {
  return { unit: "pnpm", problem: "VERSION DIFFERS FROM packageManager", hostProgram: true,
    detail: `${found} is ${has}, and package.json declares \`pnpm@${wanted}\`. ${installHint(wanted)}` };
}

function installHint(wanted: string): string {
  return `Install pnpm@${wanted} where the units' PATH finds it (\`~/.local/bin\` holds \`gh\` and \`herdr\` on this host; `
    + "https://pnpm.io/installation). `host:install` installs units and not programs, so it does not fix this.";
}

/**
 * The version `packageManager` pins when it names pnpm (`pnpm@10.34.5` or `pnpm@10.34.5+sha512...`), else null: no manifest, no
 * field or another manager all mean this project asks nothing of pnpm.
 * @param repositoryRoot the project whose package.json is read
 * @param read reads the package.json text
 */
function declaredPnpmVersion(repositoryRoot: string, read: typeof readFileSync): string | null {
  try {
    const text = String(read(join(repositoryRoot, "package.json"), "utf8"));
    return pnpmVersionOf(text);
  } catch {
    return null;
  }
}

/**
 * The pnpm version a package.json text pins in its `packageManager` field, or null when it pins none.
 * @param text the package.json text
 */
function pnpmVersionOf(text: string): string | null {
  const declared = JSON.parse(text).packageManager;
  if (typeof declared !== "string") return null;
  return /^pnpm@([^+\s]+)/.exec(declared)?.[1] ?? null;
}

/**
 * `<pnpm> --version` run from the temp directory, never the project: pnpm 10 re-executes the version a project's `packageManager` names, so a version read inside the project would always agree with it.
 * @param pnpm the path of the pnpm program to run
 */
const installedPnpmVersion = (pnpm: string) =>
  execFileSync(pnpm, ["--version"], { cwd: tmpdir(), encoding: "utf8", timeout: 30_000 });
