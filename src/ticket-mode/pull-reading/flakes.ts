// @ts-check

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { present } from "../../lib/present.ts";
import type { Flake, FlakeRead, FlakesView, FlakyTest } from "./flakes.types.ts";

/** The flake type a held test still imports from here: kept so its import line stands. */
export type { Flake } from "./flakes.types.ts";

/** How many times a test flakes in the window before it needs a fix. */
export const FLAKE_LIMIT = 3;

/** The window, in days, in which {@link FLAKE_LIMIT} flakes make a test need a fix. */
export const FLAKE_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;

/** How long the log keeps a flake: a flake older than this is dropped as the log is written, so the file stays small. */
const KEPT_DAYS = 30;

/**
 * Where the log is: `flakes.json`, in the board's state beside the reviewers' memory.
 * @param stateDirectory the board's state folder, under which the log sits
 */
export const flakesPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "flakes.json");

const isFlake = (value: unknown): value is Flake => {
  const flake = value as Partial<Record<keyof Flake, unknown>> | null;
  return typeof flake === "object" && flake !== null && typeof flake.test === "string" && typeof flake.check === "string" && typeof flake.run === "string"
    && typeof flake.head === "string" && typeof flake.pull === "string" && typeof flake.at === "number" && Number.isFinite(flake.at);
};

const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * The same flake: a rerun of one run at one head passed once for each test.
 * @param a the flake to compare
 * @param b the flake it is compared with
 */
const isSameFlake = (a: Flake, b: Flake): boolean => a.run === b.run && a.head === b.head && a.test === b.test;

/**
 * Add `found` to the log at `path`, written whole through a temporary file renamed over the last one, so a write that stops midway leaves that last one. A flake already in the log (the same run, head and test) is
 * not added twice, and those older than {@link KEPT_DAYS} days are dropped. THROWS, and writes nothing, when the log is there and cannot be read (the file is kept for a person to mend), and when the file cannot be written.
 * @param path the log's file
 * @param found the flakes to add
 * @param now the time, in epoch milliseconds, from which the kept days are counted
 */
export function recordFlakes(path: string, found: readonly Flake[], now: number): void {
  const oldest = now - KEPT_DAYS * DAY_MS;
  const read = readFlakes(path);
  if ("unreadable" in read) throw new Error(read.unreadable);
  const held = read.flakes;
  const added = found.filter((flake, index) => held.every((each) => !isSameFlake(each, flake)) && found.findIndex((each) => isSameFlake(each, flake)) === index);
  if (added.length === 0) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify([...held, ...added].filter(({ at }) => at >= oldest), null, 1));
  renameSync(`${path}.tmp`, path);
}

/** The log at `path`: no file is no flakes; a file that cannot be read, is not JSON, or holds anything but a list of flakes is `unreadable`, with the reason. */
export function readFlakes(path: string): FlakeRead {
  const text = readLogText(path);
  return typeof text === "string" ? parseFlakeLog(path, text) : text;
}

function readLogText(path: string): string | FlakeRead {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? { flakes: [] } : { unreadable: `${path} cannot be read (${firstLine(error)})` };
  }
}

function parseFlakeLog(path: string, text: string): FlakeRead {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every(isFlake) ? { flakes: parsed } : { unreadable: `${path} does not hold a list of flakes` };
  } catch (error) {
    return { unreadable: `${path} is not JSON (${firstLine(error)})` };
  }
}

/** The log at `path` as the board and `doctor` list it at `now`: the tests that need a fix, or why the log cannot be read. */
export function flakesViewOf(path: string, now: number): FlakesView {
  const read = readFlakes(path);
  return "unreadable" in read ? { limit: FLAKE_LIMIT, days: FLAKE_WINDOW_DAYS, tests: [], unreadable: read.unreadable } : flakesView(read.flakes, now);
}

/**
 * The tests that flaked {@link FLAKE_LIMIT} times or more in the {@link FLAKE_WINDOW_DAYS} days up to `now`, the one that flaked most first. PURE.
 * @param flakes the logged flakes, in any order
 * @param now the time, in epoch milliseconds, at which the window ends
 */
export function flakesView(flakes: readonly Flake[], now: number): FlakesView {
  const since = now - FLAKE_WINDOW_DAYS * DAY_MS;
  const byTest = new Map<string, Flake[]>();
  const inWindow = flakes.filter(({ at }) => at > since && at <= now);
  for (const flake of inWindow) byTest.set(flake.test, [...(byTest.get(flake.test) ?? []), flake]);
  const tests = [...byTest].filter(([, each]) => each.length >= FLAKE_LIMIT).map(([test, each]): FlakyTest =>
    ({ test, check: present(each.at(-1), "the newest flake of the test").check, count: each.length, last: Math.max(...each.map(({ at }) => at)), runs: [...new Set(each.map(({ run }) => run))] }));
  return { limit: FLAKE_LIMIT, days: FLAKE_WINDOW_DAYS, tests: tests.toSorted((a, b) => b.count - a.count || b.last - a.last) };
}
