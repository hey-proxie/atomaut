/** HEY-533: a made-up repository whose tests only wait, and a `break-check` of it */
import { chmodSync } from "node:fs";
import { delimiter, join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { listening, written } from "./break-check.e2e.test.support.ts";
import { breakCheck } from "./command.ts";
import type { BreakCheckDependencies } from "./index/command.types.ts";
import { bareRepository } from "./own-forms.e2e.test.support.ts";

const MB = 1024 ** 2;
/** Booked for two copies at the least one is counted as holding, so one further copy is made however fast the host is: each costs programs of its own, which must not differ with its speed. */
const BOOKED_BYTES = 512 * MB;
const sizes = (functions: number): string => Array.from({ length: functions }, (_, at) => `export const isSmall${at} = (n: number): boolean => n < 5;\n`).join("");
const CHECK = `import * as size from "./size.ts";\nawait new Promise((done) => setTimeout(done, 1000));\nif (!Object.values(size).every((isSmall) => isSmall(1) && !isSmall(9))) process.exit(1);\n`;

/** Break-check of a few faults in a new repository on a fixed lease of 1 core, with `cgroup` as its own and `functions` to break: what it printed and what it said. */
export async function checkedWaiting(cgroup: string | null, functions = 2) {
  passingSystemdRun();
  const root = bareRepository({ "check.mjs": CHECK, "size.ts": sizes(functions).replaceAll("n < 5", "true") }, { "size.ts": sizes(functions) });
  const report = listening();
  const said = listening();
  let reads = 0;
  const shares = { lookEveryMs: 100, read: async () => (reads += 1, { cpuMicros: 0, cpuStallMicros: 0, ioStallMicros: 0, heldBytes: MB }) };
  const environment = { ATOMAUT_BUDGET_JOBS: "1", ATOMAUT_BUDGET_MEMORY: String(BOOKED_BYTES) };
  const dependencies: BreakCheckDependencies = { cwd: root, environment, print: report.print, complain: said.print, canScope: async () => true, cgroup: () => cgroup, control: { systemctl: async () => "" }, canSandbox: async () => false, shares };
  const code = await breakCheck(["--base", "HEAD", "--fresh", "--", "node", "check.mjs"], dependencies);
  return { code, reads, report: report.lines.join("\n"), said: said.lines.join("\n") };
}

/** Put first on `PATH` a `systemd-run` that runs what follows `--`. */
function passingSystemdRun(): void {
  const directory = temporaryDirectory("break-check-more-");
  written(directory, { "systemd-run": '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n' });
  chmodSync(join(directory, "systemd-run"), 0o755);
  process.env.PATH = `${directory}${delimiter}${process.env.PATH}`;
}
