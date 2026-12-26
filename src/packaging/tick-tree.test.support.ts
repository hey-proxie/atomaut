import { copyFileSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

/** What a copy of the tick's `src/` writes itself: the tick's script and program, the gate's stand-in, and the folder that holds wake's script. Everything else is linked. */
export const OWN_TICK_ENTRIES: ReadonlySet<string> = new Set(["work-tick.ts", "work-tick-program.ts", "work-gate.ts", "commands"]);

/**
 * Wake's script in a copy of `src/`, which a test writes as a stand-in.
 * @param source the copy
 * @returns the script's path
 */
export const wakeScriptIn = (source: string): string => join(source, "commands", "wake-cli.ts");

/**
 * Gives a copy of `src/` the tick's own script and every command script but wake's, so the test writes only the program, the gate and wake.
 * @param from the real `src/`
 * @param source the copy, whose other entries the test links
 */
export function addTickScripts(from: string, source: string): void {
  copyFileSync(join(from, "work-tick.ts"), join(source, "work-tick.ts"));
  mkdirSync(join(source, "commands"));
  const others = readdirSync(join(from, "commands")).filter((name) => name !== "wake-cli.ts");
  for (const name of others) {
    symlinkSync(join(from, "commands", name), join(source, "commands", name));
  }
}
