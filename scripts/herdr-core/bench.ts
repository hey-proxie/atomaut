/** What every case shares: the isolated core, one connection to it, and the fixture programs started in it. */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { HcConnection } from "./hc-connection.ts";
import type { Launch, Program, Terminal, Verdict } from "./index.types.ts";
import type { ScratchCore } from "./scratch.ts";
import { until } from "./until.ts";

const FIXTURE = path.join(import.meta.dirname, "fixture.ts");

/** The verdict `word` on what was observed, `seen`. */
export function verdict(word: Verdict["verdict"], seen: string): Verdict {
  return { verdict: word, seen };
}

export class Bench {
  readonly programs: Program[];
  readonly core: ScratchCore;
  private current: HcConnection;

  constructor(core: ScratchCore, connection: HcConnection, programs: Program[]) {
    this.core = core;
    this.current = connection;
    this.programs = programs;
  }

  get connection(): HcConnection {
    return this.current;
  }

  /** A new connection in place of one that is closed here or by the core. */
  async reconnect(): Promise<void> {
    this.current.close();
    this.current = await this.core.connect();
  }

  get(address: string): Promise<Terminal> {
    return this.connection.call<Terminal>("terminal.get", { terminal: address });
  }

  /** Start the fixture as `launch` says and wait until it is ready. */
  async run(launch: Launch = {}): Promise<Program> {
    const folder = this.folder();
    const argv = [process.execPath, FIXTURE, folder, launch.mode ?? "plain", ...(launch.programArguments ?? [])];
    const { address, pid = 0 } = await this.connection.call<Terminal>("terminal.run", { argv, cwd: folder, ...launch.parameters });
    this.programs.push({ address, pid, folder });
    await until(`the fixture in ${address}`, () => existsSync(path.join(folder, "ready")));
    return { address, pid, folder };
  }

  private folder(): string {
    const folder = path.join(this.core.root, `p${this.programs.length}`);
    mkdirSync(folder, { recursive: true });
    return folder;
  }
}

export const typed = (program: Program): string => wrote(program, "input");
export const ticks = (program: Program): number => Number(wrote(program, "ticks"));
export const starts = (program: Program): number => wrote(program, "starts").split("\n").filter(Boolean).length;

/** What `program` wrote in `file` of its folder, or nothing yet. */
function wrote(program: Program, file: string): string {
  const full = path.join(program.folder, file);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

/** Wait until `program` has counted again, which is the proof that it still runs. */
export async function goesOn(program: Program): Promise<void> {
  const before = ticks(program);
  await until("the program to count on", () => ticks(program) > before);
}
