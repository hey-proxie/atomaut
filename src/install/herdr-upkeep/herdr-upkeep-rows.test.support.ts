/** Test support: what the two `herdr-upkeep-rows` test files share. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { writeSpy } from "../../lib/stand-ins/spy-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";
import { pluginsJson } from "./herdr-upkeep-fixture.ts";
import type { MachinePaths } from "./herdr-upkeep-rows.test.support.types.ts";

export const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));

export const BEFORE = "herdr-plugin-row-before.txt";

export const AFTER = "herdr-plugin-row-after.txt";

export const RUN = "herdr-upkeep-run.txt";

export const SPIED = ["herdr", "git", "bun", "systemctl", "launchctl"] as const;

export const CHILD_LIMIT_MS = 30_000;

/**
 * A scratch machine for the command's own process: a host HOME holding a herdr `plugins.json` at v0.4.18 (NOT the Mac's, so a command that read the host would show another row) and a host file, an empty
 * TMPDIR, a PATH whose first folder holds a spy for each program, and a network spy in every node process.
 */
export function scratchMachine() {
  const root = temporaryDirectory("herdr-upkeep-rows-");
  const [home, temporary, spies] = ["home", "tmp", "spies"].map((name) => join(root, name));
  const [spyLog, preload] = [join(root, "spy-calls.log"), join(root, "network-spy.mjs")];
  for (const directory of [home, temporary, spies]) mkdirSync(directory, { recursive: true });
  layMachine({ home, spies, spyLog, preload });
  const environment = { HOME: home, TMPDIR: temporary, PATH: `${spies}:/usr/bin:/bin`, LANG: "C", [RUN_ROOT_ENV]: process.env[RUN_ROOT_ENV], NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
  const node = (...arguments_: string[]) => spawnSync(process.execPath, arguments_, { env: environment, encoding: "utf8", timeout: CHILD_LIMIT_MS });
  const run = (...arguments_: string[]) => node(BIN, "herdr-upkeep:rows", ...arguments_);
  const spyCalls = () => readFileSync(spyLog, "utf8").split("\n").filter((line) => line !== "");
  return { root, home, tmp: temporary, spyLog, env: environment, node, run, spyCalls, out: join(root, "out") };
}

/**
 * The host's two files, the empty spy log, the network spy and the program spies.
 * @param paths where the machine's parts are
 * @param paths.home the host's HOME
 * @param paths.spies the folder of program spies
 * @param paths.spyLog the file every spy records in
 * @param paths.preload the network spy's module
 */
function layMachine({ home, spies, spyLog, preload }: MachinePaths): void {
  for (const directory of [join(home, ".config", "herdr"), join(home, ".atomaut")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(home, ".config", "herdr", "plugins.json"), pluginsJson("v0.4.18"));
  writeFileSync(join(home, ".atomaut", "host.json"), "{}\n");
  writeFileSync(spyLog, "");
  writeFileSync(preload, networkSpy(spyLog));
  for (const name of SPIED) writeSpy(join(spies, name), name, spyLog);
}

/** A module each node process loads first: it records every `fetch` and every socket connection in `log`, and refuses it, so none leaves the machine. */
export const networkSpy = (log: string): string => String.raw`
import { appendFileSync } from "node:fs";
import net from "node:net";
const refuse = (what) => {
  appendFileSync(${JSON.stringify(log)}, what + "\n");
  throw new Error("the network spy refuses " + what);
};
globalThis.fetch = async (url) => refuse("fetch " + url);
net.Socket.prototype.connect = () => refuse("connect");
`;
