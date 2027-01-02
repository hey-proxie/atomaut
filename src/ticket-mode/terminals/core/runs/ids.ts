/**
 * A run's ids (HEY-698): workspace and pane are both `core:<address>:<pid>`, so they name the terminal and the process in it. A fresh shell in the same
 * terminal has another pid and is never taken for the worker.
 */
import { createHash } from "node:crypto";

import { HcRefusedError } from "../client/errors.ts";
import type { HcTerminal } from "../client/index.types.ts";
import { getTerminal } from "./asks.ts";
import type { Core, RunId, RunTerminal } from "./index.types.ts";
import { refused } from "./refusals.ts";

const HASH_CHARS = 16;
const ID = /^core:([^:/]+):([1-9]\d*)$/;

export const LABEL = { board: "atomaut", start: "atomaut-start", run: "atomaut-run" } as const;

/** The value of the board's label: a hash of its `stateFolder`. */
export const boardLabel = (stateFolder: string): string => createHash("sha256").update(stateFolder).digest("hex").slice(0, HASH_CHARS);

export const runIdOf = ({ address, pid }: RunId): string => `core:${address}:${pid}`;

/**
 * The terminal of a run, asked of hc now, with the id's parts. Rejects with `gone` in herdr's words when the run's terminal is gone, so that nothing is
 * typed.
 * @param core the board's core
 * @param id a workspace or pane id
 * @param gone the word for a terminal that is gone
 */
export async function liveRun(core: Core, id: string, gone: string): Promise<RunTerminal> {
  const asked = parseRunId(id);
  const terminal = asked === null ? null : await terminalAt(core, asked.address);
  if (asked !== null && terminal !== null && isThatRun(core.board, terminal, asked.pid)) return terminal;
  throw refused(`there is no run ${id} on hc`, gone);
}

const isThatRun = (board: string, terminal: HcTerminal, pid: number): terminal is RunTerminal => isRunOf(board, terminal) && terminal.pid === pid;

export function parseRunId(id: string): RunId | null {
  const parts = ID.exec(id);
  return parts === null ? null : { address: parts[1] as string, pid: Number(parts[2]) };
}

/** Whether `terminal` is a live run of the board `board`: one on another machine, a finished or a kept one is none. */
export function isRunOf(board: string, terminal: HcTerminal): terminal is RunTerminal {
  if (terminal.address.includes("/") || terminal.state !== "live" || terminal.keep === true) return false;
  return typeof terminal.pid === "number" && hasRunLabels(board, terminal);
}

export const hasRunLabels = (board: string, { labels }: HcTerminal): boolean => labels[LABEL.board] === board && labels[LABEL.run] !== undefined;

/** The record at `address`, or null when the hc of `core` says it has none. */
export async function terminalAt(core: Core, address: string): Promise<HcTerminal | null> {
  try {
    return await getTerminal(core.client, address);
  } catch (error) {
    if (error instanceof HcRefusedError && error.kind === "not_found") return null;
    throw error;
  }
}
