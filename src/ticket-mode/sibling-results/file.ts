/**
 * `leftovers.json` in a finished ticket's folder (HEY-656): what the ticket left, its parent, and the reasons it shares with its siblings. The board's alone to write, as `found-on-path.json` is the run's: no second store.
 */
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { LEFTOVERS_FILE } from "../worker-files/run-file-names.ts";
import type { AllLeftovers, LeftoversFile, UnreadFile } from "./sibling-results.types.ts";

const READ_AT_ONCE = 8;

/** The path of the leftovers of the ticket `key` in `stateDirectory`. */
export const leftoversPath = (stateDirectory: string, key: string): string => join(ticketDirectory({ stateDir: stateDirectory }, key), LEFTOVERS_FILE);

/** The pull requests the saved leftovers of the ticket `key` in `stateDirectory` were read from, or null when none are saved. */
export async function savedPulls(stateDirectory: string, key: string): Promise<readonly string[] | null> {
  const saved = await readOne(leftoversPath(stateDirectory, key));
  if (saved === null) return null;
  return "v" in saved ? saved.pulls : [];
}

/** The saved leftovers of the ticket `key` in `stateDirectory`, or null when none are saved that can be read. */
export async function savedFile(stateDirectory: string, key: string): Promise<LeftoversFile | null> {
  const saved = await readOne(leftoversPath(stateDirectory, key));
  return saved !== null && "v" in saved ? saved : null;
}

/** Write `file` in its ticket's folder under `stateDirectory`, beside the old one and renamed over it. */
export async function saveLeftovers(stateDirectory: string, file: LeftoversFile): Promise<void> {
  const path = leftoversPath(stateDirectory, file.ticket);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.next`, `${JSON.stringify(file, null, 2)}\n`);
  await rename(`${path}.next`, path);
}

const isTexts = (value: unknown): boolean => Array.isArray(value) && value.every((each) => typeof each === "string");

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isLeftover = (value: unknown): boolean => isRecord(value) && [value.ticket, value.place, value.reason].every((each) => typeof each === "string") && typeof value.open === "boolean" && typeof value.timing === "boolean";

const isSharedPlace = (value: unknown): boolean => isRecord(value) && typeof value.name === "string" && typeof value.reason === "string" && typeof value.open === "boolean" && isTexts(value.tickets);

const isShared = (value: unknown): boolean => isRecord(value) && typeof value.kind === "string" && Array.isArray(value.places) && value.places.every(isSharedPlace);

const isEarlier = (value: unknown): boolean => isRecord(value) && typeof value.at === "number" && Array.isArray(value.shared) && value.shared.every(isShared);

const isFile = (value: unknown): value is LeftoversFile => isRecord(value) && value.v === 1 && typeof value.ticket === "string" && (value.parent === null || typeof value.parent === "string") && typeof value.at === "number" && (value.endedAt === undefined || typeof value.endedAt === "number") && (value.earlier === undefined || isEarlier(value.earlier))
  && isTexts(value.pulls) && Array.isArray(value.leftovers) && value.leftovers.every(isLeftover) && Array.isArray(value.shared) && value.shared.every(isShared);

/** Every ticket's leftovers in `stateDirectory`, and the files that could not be read. A ticket with no file has none. */
export async function readAllLeftovers(stateDirectory: string): Promise<AllLeftovers> {
  const keys = await ticketKeys(stateDirectory);
  const read: (LeftoversFile | UnreadFile | null)[] = [];
  for (let from = 0; from < keys.length; from += READ_AT_ONCE) {
    read.push(...(await Promise.all(keys.slice(from, from + READ_AT_ONCE).map((key) => readOne(leftoversPath(stateDirectory, key))))));
  }
  const found = read.filter((each) => each !== null);
  return { files: found.filter((each) => "v" in each), unread: found.filter((each) => "why" in each) };
}

async function ticketKeys(stateDirectory: string): Promise<string[]> {
  try {
    return await readdir(join(stateDirectory, "tickets"));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

const isMissing = (error: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

async function readOne(path: string): Promise<LeftoversFile | UnreadFile | null> {
  let text: string | null = null;
  try {
    text = await readFile(path, "utf8");
    return parsedFile(path, text);
  } catch (error) {
    return isMissing(error) ? null : { path, why: messageOf(error), text };
  }
}

/** The leftovers file the `text` at `path` holds, or why it is none. THROWS when it is not JSON. */
function parsedFile(path: string, text: string): LeftoversFile | UnreadFile {
  const parsed: unknown = JSON.parse(text);
  return isFile(parsed) ? parsed : { path, why: "it is not a leftovers file", text };
}
