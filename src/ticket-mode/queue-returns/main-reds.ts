// @ts-check
/**
 * When each check was seen red on a default branch (HEY-679), in `main-reds.json` of the board's state directory: main may be mended before the board judges a removal it caused.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { log } from "../pool/pool-state.ts";
import type { Look, MainReds, MainSeen, Next, RedRecord, RedSpan } from "./main-reds.types.ts";

/** The longest two sightings of a red may be apart and still be one stretch: past it, nobody can say the check stayed red in between. */
export const RED_GAP_MS = 30 * 60_000;

/** How long a red that ended is kept: as long as the record of the removals. */
export const RED_KEPT_MS = 14 * 24 * 60 * 60_000;

/** The last look begun for each state directory, which the next one waits for, so that none is lost to another. */
const noting = new Map<string, Promise<unknown>>();

/** The file the record is kept in, in the board's state directory `stateDirectory`. */
export const mainRedsPath = (stateDirectory: string): string => join(stateDirectory, "main-reds.json");

/** The spans each check of `repository` was seen red in, by name, as `stateDirectory` holds them. */
export async function mainRedsOf(stateDirectory: string, repository: string): Promise<MainReds> {
  const record = await loadRecord(stateDirectory);
  return record[repository] ?? {};
}

/** The record in `stateDirectory`; empty when there is none or it cannot be read, so that a failure is then taken to be the change's own. */
async function loadRecord(stateDirectory: string): Promise<RedRecord> {
  const read = await attemptAsync(async () => JSON.parse(await readFile(mainRedsPath(stateDirectory), "utf8")) as RedRecord);
  return read.ok ? read.value : {};
}

/**
 * Record in `stateDirectory` what a read of `repository`'s default branch saw (`look`): the checks red there and passing. A record that cannot be written is said and loses only this look.
 */
export function noteMainReds(stateDirectory: string, repository: string, look: Look): Promise<unknown> {
  const noted = after(noting.get(stateDirectory), () => written(stateDirectory, repository, look));
  noting.set(stateDirectory, noted);
  return noted;
}

/** Run `next` once the look `before` has ended. */
async function after(before: Promise<unknown> | undefined, next: Next): Promise<void> {
  await Promise.allSettled([before]);
  return next();
}

async function written(stateDirectory: string, repository: string, { failing, passing, now }: Look): Promise<void> {
  const record = await loadRecord(stateDirectory);
  const before = record[repository] ?? {};
  const names = new Set([...Object.keys(before), ...failing]);
  if (names.size === 0) return;
  const spansOf = (name: string) => spansAfter(before[name] ?? [], { isRed: failing.has(name), isPassing: passing?.has(name) === true, now }).filter(({ last }) => now - last <= RED_KEPT_MS);
  const kept = [...names].map((name) => [name, spansOf(name)] as const).filter(([, spans]) => spans.length > 0);
  const replaced = await attemptAsync(() => replace(mainRedsPath(stateDirectory), { ...record, [repository]: Object.fromEntries(kept) }));
  if (!replaced.ok) log(`the checks red on ${repository}'s default branch could not be recorded: ${messageOf(replaced.error)}`);
}

/** The `spans` of one check after a look at `now` that saw it red (`isRed`), passing (`isPassing`), or neither. PURE. */
function spansAfter(spans: readonly RedSpan[], { isRed, isPassing, now }: MainSeen): readonly RedSpan[] {
  const last = spans.at(-1);
  const isOpen = last !== undefined && last.over !== true && now - last.last <= RED_GAP_MS;
  if (isRed) return isOpen ? [...spans.slice(0, -1), { ...last, last: now }] : [...spans, { first: now, last: now }];
  return isOpen && isPassing ? [...spans.slice(0, -1), { ...last, over: true }] : spans;
}

async function replace(path: string, record: RedRecord): Promise<void> {
  const next = `${path}.next`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(next, `${JSON.stringify(record, null, 2)}\n`);
  await rename(next, path);
}
