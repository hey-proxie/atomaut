/**
 * The host file's migrations, run from the checkout `update-tool` moved (HEY-475). A PROGRAM, NEVER AN IMPORT: the running mover is the previous release's code, and it has to run on a host that
 * lacks a dependency of the new one, so this module imports `node:*` and types only.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { CheckoutMigration, ProgramEnding } from "./host-file-migration.types.ts";

/** Within the tick unit's `TimeoutStartSec=600`, which the dependency install shares. */
const MIGRATION_TIMEOUT_MS = 60_000;

/** The lines of `text`, a program's output, without the blank ones; none when it has no output. */
const linesOf = (text: string | null): string[] => String(text ?? "").split("\n").filter((line) => line.trim() !== "");

/**
 * Run `src/install/migration/migrate-host-file.ts` of the checkout at `root` on the host file at `hostPath`, and relay what it says. A release without the program is a roll-back, which never
 * undoes a migration (ADR 0032), so nothing is said. A program that fails is said and changes nothing else: the old keys are still read, and the next run tries again. Never throws.
 * @param migration the checkout, the host file, the start of the program and where its lines go
 * @param migration.root the tool's checkout
 * @param migration.hostPath the host file the mover reads
 * @param migration.start `spawnSync`, or a test's stand-in
 * @param migration.out where the lines go
 */
export function migrateHostFileOfCheckout({ root, hostPath, start = spawnSync, out = console }: CheckoutMigration): void {
  const program = join(root, "src", "install", "migration", "migrate-host-file.ts");
  if (!existsSync(program)) return;
  const result = start(process.execPath, [program], { encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: hostPath }, timeout: MIGRATION_TIMEOUT_MS });
  for (const line of linesOf(result.stdout)) out.log(line);
  for (const line of linesOf(result.stderr)) out.error(line);
  if (result.status !== 0) out.error(`atomaut update: ${hostPath} was not migrated, because ${program} ${endingOf(result)}; the next update tries again`);
}

function endingOf({ status, signal }: ProgramEnding): string {
  if (status !== null) return `exited ${status}`;
  return signal === null ? "could not start" : `was ended by ${signal}`;
}
