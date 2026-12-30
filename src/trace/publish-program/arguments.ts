/**
 * What the trace publisher's command line names: where the pages go, how old they may grow, which rows are drawn and how many GitHub calls the map may spend.
 *
 * `--row` names a row OR a pull request (`trace`'s own subject: a pull request draws the row it closes, so the page is titled by that row); one that closes SEVERAL rows is refused loudly, because
 * `trace` then writes a page per row at other paths and the one expected is not there.
 */
import { stateEntryPath } from "../../host/host-config.ts";
import { MS_PER_MINUTE } from "../trace-time.ts";
import type { PublishArguments } from "./arguments.types.ts";

export const DEFAULT_MAX_AGE_MINUTES = 60;
export const DEFAULT_RECENT_ROWS = 6;
/** A fifth of `trace`'s own default: the pool is the whole org's, an unread row is counted on the page, and the next run continues where this one stopped. */
const DEFAULT_MAP_CALLS = 300;

/** The directory the host serves: in the state directory, beside the store's `trace/`. */
export const defaultOut = () => stateEntryPath("trace-pages");

export function parseArguments(argv: string[]): PublishArguments {
  const flags: Record<string, string[]> = {};
  for (let index = 0; index < argv.length; index += 2) (flags[argv[index].replace(/^--/, "")] ??= []).push(argv[index + 1]);
  refuseStrayFlags(flags);
  return {
    out: flags.out?.[0] ?? defaultOut(),
    maxAgeMs: wholeFlag(flags, "max-age-minutes", DEFAULT_MAX_AGE_MINUTES) * MS_PER_MINUTE,
    recent: wholeFlag(flags, "recent", DEFAULT_RECENT_ROWS),
    rows: (flags.row ?? []).map(Number).filter((row) => Number.isSafeInteger(row) && row > 0),
    calls: wholeFlag(flags, "calls", DEFAULT_MAP_CALLS),
  };
}

function refuseStrayFlags(flags: Record<string, string[]>) {
  const known = new Set(["out", "max-age-minutes", "recent", "row", "calls"]);
  const stray = Object.keys(flags).filter((name) => !known.has(name));
  if (stray.length > 0) throw new Error(`unknown flag --${stray[0]}. usage: publish [--out <dir>] [--max-age-minutes <n>] [--recent <n>] [--row <n>]... [--calls <n>]`);
}

function wholeFlag(flags: Record<string, string[]>, name: string, fallback: number): number {
  const value = flags[name] === undefined ? fallback : Number(flags[name][0]);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`--${name} must be a whole number (got ${flags[name]?.[0]})`);
  return value;
}
