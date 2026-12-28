/** Test support: the directories `ticket-only-host-readers.test.ts` and its end-to-end file run in. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Run } from "./ticket-only-host-readers.types.ts";

export const freshDirectory = (name: string): string => temporaryDirectory(`ticket-only-host-readers-${name}-`);

/** Runs `run` with the working directory changed to a directory that is a project of its own, then puts it back. */
export function inProjectDirectory<T>(run: Run<T>): T {
  const before = process.cwd();
  try {
    process.chdir(projectDirectory());
    return run();
  } finally {
    process.chdir(before);
  }
}

/** A working directory that is a project of its own: its switches turn `outside.trunk` on, and its declaration names a tracker. What a blank root would be read against. */
export function projectDirectory(): string {
  const cwd = freshDirectory("cwd");
  mkdirSync(join(cwd, ".agent-org"));
  writeFileSync(join(cwd, ".agent-org", "decisions.json"), JSON.stringify({ "outside.trunk": true }));
  writeFileSync(join(cwd, ".agent-org", "project.json"), JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "cwd-owner/cwd-repo" }], roles: { dir: ".agent-org/roles" } }));
  return cwd;
}
