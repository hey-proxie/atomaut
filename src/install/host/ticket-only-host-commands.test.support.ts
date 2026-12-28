/** Test support: what the two `ticket-only-host-commands` test files share. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { EnvironmentWork } from "./ticket-only-host-commands.types.ts";

export const scratch = temporaryDirectoryForFile("ticket-only-host-commands-");

/** A new name in the scratch directory, `<prefix>-<n>`, numbered from 0 in the order the names are asked for. */
export const numbered = (() => {
  let count = 0;
  return (prefix: string): string => join(scratch, `${prefix}-${count++}`);
})();

export const hostFile = (host: unknown): string => {
  const directory = numbered("host");
  mkdirSync(directory);
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify(host));
  return path;
};

/** Runs `run` with `variables` set in this process's environment (`undefined` removes one), then puts every one back: `runProgram` adds its env to this process's. */
export function withEnvironment<T>(variables: Record<string, string | undefined>, run: EnvironmentWork<T>): T {
  const saved = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  try {
    setEnvironment(variables);
    return run();
  } finally {
    setEnvironment(saved);
  }
}

export function setEnvironment(variables: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(variables)) {
    if (value === undefined) Reflect.deleteProperty(process.env, key); else process.env[key] = value;
  }
}
