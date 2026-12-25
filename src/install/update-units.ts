// @ts-check
/**
 * The unit migration an update runs from the release it moves to (HEY-179).
 *
 * THE CODE RUNNING AN UPDATE IS THE PREVIOUS RELEASE'S, and its `unitFor` writes the previous release's unit text: it finds nothing to change, so a unit a release changes (a variable in the `instance` or
 * `ui` plist, say) waited for the NEXT update, or for `atomaut start`. So the update runs the migration as a program of `<tool>/current`, as `hostInstallUpkeep` runs `host:install` (A11-354): the new
 * release's code writes the new release's units, and loads each one again (`migrateInstall`).
 *
 * IT ALSO RUNS THE HOST FILE'S NUMBERED MIGRATIONS (HEY-399, `migration/host-format.ts`), after the units, for the same reason: the new release's code has to write its own shape.
 *
 * IT IS RUN BY PATH, `node <tool>/current/src/install/update-units.ts --from <oldRoot>`, and is no command: nothing in `src/commands.ts`, nothing a person types. It takes no update lock, because the update
 * that runs it holds it. A `current` that does not have this file (a move back to an older release) is migrated in-process, as before. A program that FAILS is said and not replaced by the in-process
 * migration: that code is the older release's, and would write the older units back over a half-done rewrite. The update goes on; the next one tries again.
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { hostSettings } from "./instance-queue.ts";
import { hostFilePath } from "./paths.ts";
import { runProgram } from "./programs/plugin-install.ts";
import type { Run } from "./programs/plugin-install.types.ts";
import { defaultServiceDependencies } from "./service.ts";
import { migrateHostFormat } from "./migration/host-format.ts";
import { hostAfterMove, migrateInstall } from "./tool-copy/tool-migrate.ts";
import { currentLink, toolDirectory } from "./tool-copy/tool-versions.ts";
import type { MainOptions, Overrides, Through, Warn } from "./update-units.types.ts";

const PROGRAM = join("src", "install", "update-units.ts");

/** The words of `text`, one line each, without the empty ones. */
const linesOf = (text: string): string[] => text.split("\n").map((line) => line.trimEnd()).filter((line) => line !== "");

/**
 * The unit migration of the release `current` names, run as its own program, for an update that came from `oldRoot`. Never throws.
 * @param through the install, the code the update runs from, the fallback and the seams
 * @returns the lines it printed (`sayMigrated` says them); none when it failed, after saying why on `warn`. `inProcess` runs when `current` has no such program.
 */
export function migrateThroughCurrent(through: Through): string[] {
  const { tool, oldRoot, inProcess, run = runProgram, exists = existsSync, node = process.execPath, env: environment = process.env, warn = console.error } = through;
  const program = join(currentLink(tool), PROGRAM);
  if (!exists(program)) return inProcess();
  return saidBy(run(node, [program, "--from", oldRoot], { ATOMAUT_HOST: hostFilePath(environment) }), currentLink(tool), warn);
}

/**
 * What the program's `result` says: its stdout lines when it exited 0, with its stderr on `warn` either way, and when it failed why the units of `current` were not rewritten.
 * @param result what the run answered
 * @param current the release the program belongs to
 * @param warn where warnings go
 */
function saidBy(result: ReturnType<Run>, current: string, warn: Warn): string[] {
  const isFailed = result.status !== 0;
  const why = result.status === null ? "it could not start" : `it exited ${result.status}`;
  if (isFailed) warn(`atomaut update: the units of ${current} were not rewritten (${why}):`);
  for (const line of linesOf(result.stderr)) warn(line);
  return isFailed ? [] : linesOf(result.stdout);
}

/**
 * The program: migrate the install from `--from` and then the host file's format, printing one line per thing rewritten.
 * @param argv the arguments after the file
 * @param options where the lines go, and the arguments that replace the host's own (a test's)
 * @param options.out where the lines go
 * @param options.overrides replace the host's own arguments (a test's)
 * @returns the exit code: 0, or 1 with the message on `out.error`
 */
export async function main(argv: string[], { out = console, overrides = {} }: MainOptions = {}): Promise<number> {
  try {
    await printMigration(argv, out, overrides);
    return 0;
  } catch (error) {
    out.error((error as Error).message);
    return 1;
  }
}

/**
 * Prints each line the migration of `argv` gives, to `out`.
 * @param argv the arguments after the file
 * @param out where the lines go
 * @param overrides replace the host's own arguments (a test's)
 */
async function printMigration(argv: string[], out: Required<MainOptions>["out"], overrides: Required<MainOptions>["overrides"]): Promise<void> {
  const lines = await migrateFrom(argv, out, overrides);
  for (const line of lines) out.log(line);
}

/**
 * The lines `migrateInstall` and then the host file's migrations return for the code `--from` names, their warnings said on `out.error`.
 * @param argv the program's arguments
 * @param out where the warnings go
 * @param overrides replace the host's own arguments
 */
async function migrateFrom(argv: string[], out: Pick<Console, "error">, overrides: Overrides): Promise<string[]> {
  const { values } = parseArgs({ args: argv, options: { from: { type: "string" } } });
  if (values.from === undefined) throw new Error("--from <the root of the code that runs the update> is required");
  const home = homedir();
  const install = {
    oldRoot: values.from, tool: toolDirectory(process.env, home), home, env: process.env, services: defaultServiceDependencies(), hostPath: hostFilePath(process.env),
    binDir: hostSettings()?.binDir ?? join(home, ".local", "bin"), warn: (line: string) => out.error(line), ...overrides,
  };
  const units = migrateInstall(install);
  return [...units, ...(await migrateHostFormat({ ...hostAfterMove(install), now: () => new Date(), warn: install.warn }))];
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) process.exitCode = await main(process.argv.slice(2));
