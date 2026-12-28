/**
 * The episode record: the file an open incident is kept in beside the store, read and written as one record, and the effects that have landed on it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { LogLine } from "../index.types.ts";
import type { Episode, SendEffect } from "./episode-record.types.ts";

export const NO_EPISODE: Episode = Object.freeze({ open: false, since: null, commented: false, ordered: false });

const firstLine = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n", 1)[0].slice(0, 200);

/**
 * The episode's file: beside the store, named for it, so a scratch store has a scratch episode.
 * @param storePath the store the episode belongs to
 */
export const episodeFileFor = (storePath: string) => `${storePath}.freshness-episode.json`;

/**
 * Written to a sibling and renamed, as `ingest-state.ts` writes its own: a run killed mid-write leaves the old record.
 * @param path the episode's file
 * @param episode the episode to write
 */
export function writeEpisode(path: string, episode: Episode) {
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.${process.pid}.tmp`;
  writeFileSync(partial, JSON.stringify(episode));
  renameSync(partial, path);
}

export function readEpisode(path: string, log: LogLine): Episode {
  if (!existsSync(path)) return NO_EPISODE;
  return parseEpisodeFile(path, log);
}

function parseEpisodeFile(path: string, log: LogLine): Episode {
  try {
    return episodeFrom(readFileSync(path, "utf8"));
  } catch (error) {
    log(`trace freshness: ${path} could not be read (${firstLine(error)}); the episode starts afresh, so an open one may be raised a second time`);
    return NO_EPISODE;
  }
}

function episodeFrom(text: string): Episode {
  const parsed = JSON.parse(text);
  if (typeof parsed?.open !== "boolean" || typeof parsed.commented !== "boolean" || typeof parsed.ordered !== "boolean") throw new TypeError("not an episode record");
  return parsed;
}

/**
 * Whether the effect landed. A refusal is reported and returned, never thrown: the other effect and the state write still happen.
 * @param what the effect, as the log names it
 * @param send the effect to send
 * @param log where a refusal is reported
 */
export async function isLanded(what: string, send: SendEffect, log: LogLine): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (error) {
    log(`trace freshness: the ${what} was refused (${firstLine(error)}); it is tried again next run`);
    return false;
  }
}
