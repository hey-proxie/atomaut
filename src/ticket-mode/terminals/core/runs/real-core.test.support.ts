/** The pinned real hc in a folder of the test's own (HEY-698), and the boards on it. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { OWN_STEPS } from "../../../../../scripts/herdr-core/fetch.ts";
import { scratchCore } from "../../../../../scripts/herdr-core/scratch.ts";
import { singleQuoted } from "../../../../lib/text/single-quoted.ts";
import type { Board, BoardFolders, IsSo, RealCore } from "./real-core.test.support.types.ts";
import { turnFile } from "./turns.ts";

const FIXTURE = fileURLToPath(new URL("fixture-agent.test.support.ts", import.meta.url));
const WAIT_MS = 20_000;
const LOOK_MS = 25;

/** The pinned core, unpacked from the archive `ATOMAUT_HC_ARCHIVE` names and started, with `planted` in its environment. Its sum is checked again. */
export async function realCore(planted: Readonly<Record<string, string>> = {}): Promise<RealCore> {
  const archive = process.env.ATOMAUT_HC_ARCHIVE;
  if (archive === undefined) throw new Error("ATOMAUT_HC_ARCHIVE names no archive: node scripts/herdr-core/download.ts <file> writes the pinned one");
  const core = await scratchCore({ ...OWN_STEPS, download: async () => readFileSync(archive) });
  Object.assign(core.environment, planted);
  await core.start();
  return { core, stop: async () => assertNothingLeft(await core.destroy([])) };
}

function assertNothingLeft(left: readonly number[]): void {
  if (left.length > 0) throw new Error(`processes of the scratch core would not end: ${left.join(", ")}`);
}

/** A new board on the core of `socket`. */
export function board(socket: string): Board {
  const folders = boardFolders();
  const { root, state, bin, worktree, program, runs } = folders;
  const environment = { PATH: `${bin}:/usr/bin:/bin`, HOME: root, LANG: "C.UTF-8" };
  const host = { socket, stateFolder: state, runFolder: (name: string) => path.join(runs, name), environment };
  return { host, worktree, folder: program, standIn: (name) => standIn(folders, name), remove: () => rmSync(root, { recursive: true, force: true }) };
}

function boardFolders(): BoardFolders {
  const root = mkdtempSync(path.join(tmpdir(), "hc-board-"));
  const own = (name: string): string => {
    mkdirSync(path.join(root, name));
    return path.join(root, name);
  };
  return { root, state: own("state"), bin: own("bin"), worktree: own("worktree"), program: own("program"), runs: own("runs") };
}

/** Write the `claude` of a board for the run `name`: its `bin` folder holds it, and it is given the `program` folder and the turn file under `state`. */
function standIn({ state, bin, program }: BoardFolders, name: string): void {
  const words = [process.execPath, FIXTURE, program, turnFile(state, name), name].map((word) => singleQuoted(word)).join(" ");
  writeFileSync(path.join(bin, "claude"), `#!/bin/sh\nexec ${words} "$@"\n`, { mode: 0o700 });
}

/** Wait until `isSo`, or fail saying `what` never happened. */
export async function waitFor(what: string, isSo: IsSo): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await isSo())) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in ${WAIT_MS} ms`);
    await sleep(LOOK_MS);
  }
}
