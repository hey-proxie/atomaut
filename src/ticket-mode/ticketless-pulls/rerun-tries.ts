// @ts-check
/**
 * The reruns the board has made of the cancelled runs that block a pull request no ticket holds (A11-618), kept per pull request and head in `ticketless-reruns.json` of the board's state directory.
 *
 * A TICKET'S PULL REQUEST KEEPS ITS TRIES IN THE RUN'S LOG (`pool-cancelled-gate.ts`); A PULL REQUEST NO TICKET HOLDS HAS NO RUN LOG, so they are kept here. They outlive a restart of the board, which is what bounds the reruns: a file that
 * was lost would let the board rerun a head's cancelled runs again at every sweep. The file is written beside the old one and renamed over it, as `board-signals/store.ts` writes the signals.
 *
 * A PULL REQUEST'S ENTRY IS ONLY EVER ABOUT ITS HEAD: the sweep carries an entry forward while the pull request is listed and its head is the one the entry names, and drops it when the pull request is gone or a push moved the head.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CancelledTries } from "../pr-state-machine/pr-state-machine.ts";

/** The reruns taken and refused for one pull request at one head, whether the board stopped, and when it did (ms). */
export type PullTries = CancelledTries & Readonly<{ head: string; stoppedAt?: number }>;

/** Every pull request's tries, by the pull request's address. */
export type RerunTries = Readonly<Record<string, PullTries>>;

/** The tries of a head nothing was done at. */
export const NO_TRIES: CancelledTries = { taken: 0, refused: 0, stopped: false };

/** The file the tries are kept in, in the board's state directory `stateDir`. */
export const rerunTriesPath = (stateDir: string): string => join(stateDir, "ticketless-reruns.json");

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isPullTries = (value: unknown): value is PullTries => isPlainObject(value) && typeof value.head === "string" && typeof value.taken === "number" && typeof value.refused === "number"
  && typeof value.stopped === "boolean" && (value.stoppedAt === undefined || typeof value.stoppedAt === "number");

const isRerunTries = (value: unknown): value is RerunTries => isPlainObject(value) && Object.values(value).every(isPullTries);

/** Replace the tries in `stateDir` with `tries`, written to a temporary file beside the old one and renamed over it. Nothing is written when they are what the file holds, or when there is no file and no tries. */
export function saveRerunTries(stateDir: string, tries: RerunTries): void {
  if (JSON.stringify(loadRerunTries(stateDir)) === JSON.stringify(tries)) return;
  const path = rerunTriesPath(stateDir);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(tries, null, 2)}\n`);
  renameSync(next, path);
}

/** The tries in `stateDir`, or none when there is no file. A file that cannot be read THROWS: read as empty, it would forget what the board did and rerun a head's cancelled runs without a bound. */
export function loadRerunTries(stateDir: string): RerunTries {
  const path = rerunTriesPath(stateDir);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRerunTries(parsed)) throw new Error(`${path} is not a record of the board's reruns of pull requests no ticket holds`);
  return parsed;
}

/** The entry `tries` hold for the pull request at `url` at `head`, or none when it has no entry or the entry is about an older head. PURE. */
export const entryAt = (tries: RerunTries, url: string, head: string): PullTries | undefined => (tries[url]?.head === head ? tries[url] : undefined);
