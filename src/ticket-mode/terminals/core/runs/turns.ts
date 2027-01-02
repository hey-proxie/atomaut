/** The turn file of a run (HEY-698): hc knows neither working, idle nor a session id for Claude, so the run's own hooks write them. */
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import type { Turn } from "./index.types.ts";

export const turnFile = (stateFolder: string, name: string): string => path.join(stateFolder, "tickets", "core-turns", `${name}.json`);

/** What the run `name` last said under `stateFolder`, or null when it has said nothing readable. */
export function readTurn(stateFolder: string, name: string): Turn | null {
  try {
    const turn: unknown = JSON.parse(readFileSync(turnFile(stateFolder, name), "utf8"));
    return isTurn(turn) ? turn : null;
  } catch {
    return null;
  }
}

/** A new process of the run `name` has said nothing yet under `stateFolder`. */
export const forgetTurn = (stateFolder: string, name: string): void => rmSync(turnFile(stateFolder, name), { force: true });

function isTurn(value: unknown): value is Turn {
  if (typeof value !== "object" || value === null) return false;
  const { state, session } = value as Readonly<Record<string, unknown>>;
  return (state === "working" || state === "idle") && (session === null || typeof session === "string");
}
