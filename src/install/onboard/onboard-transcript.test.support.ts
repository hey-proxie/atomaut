/** What `onboard-transcript.test.ts` and `onboard-transcript.e2e.test.ts` both use. */
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

export const MACHINE_WIDE = ["tailscale", "systemctl", "launchctl", "herdr", "security"] as const;
export const KEYCHAIN_LINE = "atomaut keeps your Linear key in the macOS Keychain.";
export const PRIVATE_FILE_LINE = "atomaut keeps your Linear key in a private file, ~/.atomaut/linear.key, readable only by you.";

/** Every file under `directory` with its text, by relative path: what a run that changes nothing leaves as it was. */
export function snapshot(directory: string): Record<string, string> {
  const files: Record<string, string> = {};
  const names = readdirSync(directory, { recursive: true }) as string[];
  for (const name of names) if (statSync(join(directory, name)).isFile()) files[name] = readFileSync(join(directory, name), "utf8");
  return files;
}

/** A machine to run the command on: a host home, a temp directory, and spies for the machine-wide programs ahead of the real ones on PATH, each logging its arguments and exiting 1. `extraEnvironment` is added to the environment the command runs in. */
export function hostMachine(extraEnvironment: Record<string, string> = {}) {
  const work = temporaryDirectory("onboard-transcript-test-");
  const [bin, home, temporary] = ["bin", "home", "tmp"].map((name) => join(work, name));
  const log = join(work, "spy.log");
  for (const directory of [bin, home, temporary]) mkdirSync(directory);
  writeFileSync(log, "");
  for (const name of MACHINE_WIDE) writeSpy(join(bin, name), name, log);
  const environment = { HOME: home, TMPDIR: temporary, PATH: `${bin}:${process.env.PATH ?? ""}`, LANG: "C", ...extraEnvironment };
  return { work, home, temp: temporary, env: environment, out: join(work, "out"), spied: () => readFileSync(log, "utf8").split("\n").filter((line) => line !== "") };
}

/** Writes the spy program `name` at `path`: it appends its name and arguments to `log` and exits 1, as a program that is not running does. */
function writeSpy(path: string, name: string, log: string): void {
  writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> "${log}"\nexit 1\n`);
  chmodSync(path, 0o755);
}

/** The two transcripts the command wrote into `out`, as lines. */
export function transcripts(out: string) {
  const lines = (name: string) => readFileSync(join(out, name), "utf8").split("\n");
  return { linux: lines("onboard-linux.txt"), macos: lines("onboard-macos.txt") };
}
