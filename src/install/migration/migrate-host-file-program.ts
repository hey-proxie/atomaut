// @ts-check
/**
 * The host file's numbered migrations (`host-format.ts`, ADR 0032), as the one step every way of getting a new version runs: `atomaut update` calls {@link migrateHostFile} from
 * `update-units.ts`, and `update-tool` runs `migrate-host-file.ts` of the checkout it moved (HEY-475).
 *
 * IT IS RUN BY PATH, `node <checkout>/src/install/migration/migrate-host-file.ts`, and is no command. The code that moves a checkout is the previous release's and knows only its own formats,
 * so the migration has to be a program of the release moved to. The host file is the one `ATOMAUT_HOST` names.
 */
import { homedir } from "node:os";

import { hostFilePath } from "../paths.ts";
import { hostAfterMove } from "../tool-copy/tool-migrate.ts";
import { toolDirectory } from "../tool-copy/tool-versions.ts";
import { migrateDeclaredState } from "./declared-state-migration.ts";
import { migrateHostFormat } from "./host-format.ts";
import type { HostFileMigration, MigrateHostFileOptions } from "./migrate-host-file.types.ts";

/**
 * Migrate the host file of the install `migration` names, where it stands once the update moved its folder. Never throws for a file that cannot be migrated: that is said on `warn`.
 * @param migration the install, and where a warning goes
 * @returns the lines to say: one when the file was written
 */
export const migrateHostFile = (migration: HostFileMigration): Promise<string[]> =>
  migrateHostFormat({ ...hostAfterMove(migration), now: () => new Date(), warn: migration.warn });

/**
 * The program: migrate this host's file, printing each line on `out.log` and each warning on `out.error`.
 * @param options where the lines go
 * @param options.out where the lines go
 * @returns the exit code: 0, or 1 with the message on `out.error`
 */
export async function main({ out = console }: MigrateHostFileOptions = {}): Promise<number> {
  try {
    await printMigration(out);
    return 0;
  } catch (error) {
    out.error((error as Error).message);
    return 1;
  }
}

/** Migrates this host's file, and the state its declared directory is owed, which `update-tool` moves by this program alone (HEY-600); says each line to `out`. */
async function printMigration(out: Required<MigrateHostFileOptions>["out"]): Promise<void> {
  const home = homedir();
  const warn = (line: string) => out.error(line);
  const moved = migrateDeclaredState({ home, environment: process.env, warn });
  const lines = [...moved, ...(await migrateHostFile({ home, tool: toolDirectory(process.env, home), hostPath: hostFilePath(process.env), env: process.env, warn }))];
  for (const line of lines) out.log(line);
}
