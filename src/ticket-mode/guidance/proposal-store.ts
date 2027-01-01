// @ts-check
/**
 * The proposals waiting for an owner, one file each in the board's state directory. No brief reads them. One that nobody accepts is deleted after 30 days.
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Proposal } from "./proposals.types.ts";

/** How long a proposal is kept. */
export const KEPT_DAYS = 30;

const KEPT_MS = KEPT_DAYS * 24 * 60 * 60 * 1000;

const folderOf = (stateDirectory: string): string => join(stateDirectory, "guidance", "proposals");

const fileOf = (stateDirectory: string, id: string): string => join(folderOf(stateDirectory), `${id}.json`);

/**
 * Keeps `proposal`, over the one of the same id.
 * @param stateDirectory the board's state directory
 * @param proposal what is proposed
 */
export async function keepProposal(stateDirectory: string, proposal: Proposal): Promise<void> {
  await mkdir(folderOf(stateDirectory), { recursive: true, mode: 0o700 });
  const kept = fileOf(stateDirectory, proposal.id);
  await writeFile(`${kept}.tmp`, `${JSON.stringify(proposal, null, 2)}\n`, { mode: 0o600 });
  await rename(`${kept}.tmp`, kept);
}

/**
 * Deletes the proposals over their time at `now`: what the board does on each pass.
 * @param stateDirectory the board's state directory
 * @param now the time, in milliseconds
 */
export async function dropExpired(stateDirectory: string, now: number): Promise<void> {
  await proposalsIn(stateDirectory, now);
}

/**
 * The proposals kept at `now`, oldest first; one that is over its time, or cannot be read, is deleted.
 * @param stateDirectory the board's state directory
 * @param now the time, in milliseconds
 */
export async function proposalsIn(stateDirectory: string, now: number): Promise<Proposal[]> {
  const folder = folderOf(stateDirectory);
  const names = await namesIn(folder);
  const kept = await Promise.all(names.map((name) => keptOf(join(folder, name), now)));
  return kept.flat().toSorted((first, second) => first.at - second.at);
}

async function keptOf(path: string, now: number): Promise<Proposal[]> {
  const proposal = await readProposal(path);
  if (proposal !== null && now - proposal.at <= KEPT_MS) return [proposal];
  await rm(path, { force: true });
  return [];
}

async function readProposal(path: string): Promise<Proposal | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Proposal;
  } catch {
    return null;
  }
}

async function namesIn(folder: string): Promise<string[]> {
  try {
    const names = await readdir(folder);
    return names.filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
}

export async function dropProposal(stateDirectory: string, id: string): Promise<void> {
  await rm(fileOf(stateDirectory, id), { force: true });
}
