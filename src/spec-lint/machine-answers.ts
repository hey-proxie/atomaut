/**
 * The lint's three questions answered from this machine: does a file exist, is a program on PATH, does a command line parse.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, join } from "node:path";

import type { LintDependencies } from "./machine-answers.types.ts";
import { REPO_PREFIX } from "./spec-findings.ts";

/**
 * The lint's three questions answered from this machine. `roots` maps a Region `repo:` prefix to a checkout, with `""` the row's own repository; a prefix with
 * no root is `null` (could not tell), never `false`.
 *
 * @param roots the checkout of each repository, by its prefix
 */
export function machineDependencies(roots: Readonly<Record<string, string>>): LintDependencies {
  return {
    fileExists: (path) => {
      const prefix = REPO_PREFIX.exec(path)?.[1] ?? "";
      const root = roots[prefix];
      return root === undefined ? null : existsSync(join(root, path.replace(REPO_PREFIX, "")));
    },
    onPath: (name) => isExecutableOnPath(name),
    shellParses: bashParses,
  };
}

/**
 * `bash -n`: PARSES, does not run. `null` when bash itself could not be started.
 *
 * @param command the command line to parse
 */
export function bashParses(command: string): boolean | null {
  const result = spawnSync("bash", ["-n", "-c", command], { encoding: "utf8", timeout: 5000 });
  return result.error === undefined && result.status !== null ? result.status === 0 : null;
}

/**
 * Is `name` an executable file on `PATH`, or (when it has a `/`) at that path. A candidate that is missing or not executable is `false`, and that is the only answer this question has.
 *
 * @param name the executable's name, or a path
 * @param environment the environment to read `PATH` and `HOME` from
 */
export function isExecutableOnPath(name: string, environment: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const candidates = name.includes("/")
    ? [name.replace(/^~(?=\/)/, () => environment.HOME ?? "~")]
    : (environment.PATH ?? "").split(delimiter).filter((directory) => directory !== "").map((directory) => join(directory, name));
  return candidates.some(isExecutableFile);
}

function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
