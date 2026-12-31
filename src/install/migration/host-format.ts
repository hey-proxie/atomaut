/**
 * The format number of `host.json` and the numbered migrations that change its shape (HEY-399, ADR 0032). `formatVersion` absent means 1. An added setting takes no number; a rename, a move or a removal
 * is one entry of {@link HOST_MIGRATIONS}, run once at update by the new release's code. An entry that changes the file waits while a run holds a version that cannot read the new form, since that run reads the file at once.
 */
import { lstatSync, readFileSync } from "node:fs";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/versions/release-tag.ts";
import { toolVersionAt } from "../../lib/versions/version-folder-name.ts";
import { knownHostFile } from "../../ticket-mode/settings/unknown-settings.ts";
import { hostFileRefusal } from "../host/host-file-paths.ts";
import { nameStamp, replaceKeepingCopy } from "../write-atomic.ts";
import type { Applied, EntryRun, FormatChange, HostFormatMove, HostMigration, HostWithFormat, Pending } from "./host-format.types.ts";
import { moveToolToLink } from "./host-tool-migration.ts";
import { migrateHost, planHostFix } from "./migrate-host.ts";

/** Migration 2: the old keys of a host file's `text` that `tickets.providers` replaced (A11-144) move into their blocks. They are still read, so it removes none. With nothing to move, `planHostFix` is not asked, since it also refuses a shape for its own reasons. Whether anything moves is judged on the settings this version knows, so an unknown one holds back no file that has nothing to move. */
async function moveIntoProviderBlocks(text: string): Promise<FormatChange> {
  if (migrateHost(knownHostFile(JSON.parse(text)).host as Record<string, unknown>).moves.length === 0) return { kind: "unchanged" };
  const fix = await planHostFix(text);
  if (fix.kind === "nothing") return { kind: "unchanged" };
  return fix.kind === "refused" ? fix : { kind: "changed", text: fix.text };
}

export const HOST_MIGRATIONS: readonly HostMigration[] = [
  { to: 2, says: "old keys are in their tickets.providers blocks", readableFrom: "v0.263.0", removes: [], change: moveIntoProviderBlocks },
  { to: 3, says: "a `tool` outside the installed version is its link", readableFrom: "v0.263.0", removes: [], change: moveToolToLink },
];

/** The number this release writes. */
export const FORMAT_VERSION = HOST_MIGRATIONS.at(-1)?.to ?? 1;

/**
 * Run each migration above the host file's number, in order, keeping the file as it was beside it. Nothing is written for a file that is not there, is up to date, or cannot be changed,
 * which is said on `warn`. A file with a higher number is left as it is, so a roll-back never undoes a migration. Never throws.
 * @param move the file and what the run needs
 * @returns one line when the file was written; none otherwise
 */
export async function migrateHostFormat(move: HostFormatMove): Promise<string[]> {
  try {
    const pending = pendingOf(move);
    return pending === null ? [] : written(pending, await applied(pending, move), move);
  } catch (error) {
    move.warn(`atomaut update: ${move.hostPath} was not migrated: ${messageOf(error)}`);
    return [];
  }
}

/** What is left to run on the file at `move`'s path, or null for a file that is not there, is up to date, or cannot be changed, which is said. */
function pendingOf(move: HostFormatMove): Pending | null {
  if (lstatSync(move.hostPath, { throwIfNoEntry: false }) === undefined) return null;
  const refusal = hostFileRefusal(move.hostPath);
  if (refusal !== null) return notMigrated(move, refusal);
  const text = readFileSync(move.hostPath, "utf8");
  const host = JSON.parse(text) as unknown;
  if (typeof host !== "object" || host === null || Array.isArray(host)) return notMigrated(move, `${move.hostPath} does not hold a JSON object`);
  const from = formatOf(host);
  if (from === null) return notMigrated(move, `formatVersion in ${move.hostPath} is not a whole number of 1 or more`);
  const entries = (move.migrations ?? HOST_MIGRATIONS).filter(({ to }) => to > from);
  return entries.length === 0 ? null : { text, from, entries };
}

function notMigrated({ warn }: HostFormatMove, why: string): null {
  warn(`atomaut update: the host file was not migrated: ${why}`);
  return null;
}

/**
 * The format number of a parsed host file: 1 when it names none, and null when what it names is not a whole number of 1 or more.
 * @param host the parsed host file
 */
export function formatOf(host: unknown): number | null {
  const named = (host as HostWithFormat | null)?.formatVersion;
  if (named === undefined) return 1;
  return Number.isSafeInteger(named) && (named as number) >= 1 ? (named as number) : null;
}

/** The file of `pending` with each entry applied up to the first that has to wait or is refused; later ones wait behind it, and `move` is told why. */
async function applied(pending: Pending, move: HostFormatMove): Promise<Applied> {
  const held = attempt(move.heldRoots);
  const roots = held.ok ? held.value : null;
  const done: Applied = { text: pending.text, ran: [] };
  return afterEntries(pending.entries, { done, roots, link: move.toolLink(), warn: move.warn });
}

/** What is done once each of `entries` ran in order after what `run` had done, stopping at the first that cannot. */
async function afterEntries(entries: readonly HostMigration[], run: EntryRun): Promise<Applied> {
  const [migration, ...later] = entries;
  if (migration === undefined) return run.done;
  const done = await afterEntry(migration, run);
  return done === null ? run.done : afterEntries(later, { ...run, done });
}

/** What is done once `migration` ran after what was `done`, with the installed tool at `link`, or null when its change has to wait for the held `roots` or is refused, which `warn` is told. An entry that changes nothing in the file waits for no run. */
async function afterEntry(migration: HostMigration, { done, roots, link, warn }: EntryRun): Promise<Applied | null> {
  const planned = await migration.change(done.text, link);
  const wait = planned.kind === "changed" ? waitFor(migration, roots) : null;
  const change: FormatChange = wait === null ? planned : { kind: "refused", reason: wait };
  if (change.kind === "refused") {
    warn(`atomaut update: the host file was not migrated to format ${migration.to}: ${change.reason}`);
    return null;
  }
  return { text: change.kind === "changed" ? change.text : done.text, ran: [...done.ran, migration] };
}

/**
 * Why the entry, whose new form is `readableFrom` a release, cannot run beside the held `roots` yet, or null. A checkout is told by its `package.json` as it is now: a run's hooks name its `src/bin.ts` by path,
 * so the run's next command runs what the checkout holds. A folder that names no release cannot be told, so it counts as one that does not read it.
 */
function waitFor({ readableFrom }: HostMigration, roots: readonly string[] | null): string | null {
  if (roots === null) return "the queue cannot be read, so it waits; the next update tries again";
  const older = roots.filter((root) => !canRead(toolVersionAt(root), readableFrom));
  return older.length === 0 ? null : `it waits for the runs on ${older.join(", ")}, which may not read the new form (${readableFrom} and later do); the next update tries again`;
}

const canRead = (version: string | null, from: string): boolean => version !== null && isReleaseTag(version) && compareReleaseTags(version, from) >= 0;

/** Write what was `done` to the file of `move`, and its number, in one write, unless the file changed since `pending` read it. */
function written(pending: Pending, done: Applied, move: HostFormatMove): string[] {
  const last = done.ran.at(-1);
  if (last === undefined) return [];
  if (readFileSync(move.hostPath, "utf8") !== pending.text) {
    move.warn(`atomaut update: ${move.hostPath} changed while it was migrated, so nothing was written; the next update tries again`);
    return [];
  }
  const next = `${JSON.stringify({ ...JSON.parse(done.text), formatVersion: last.to }, null, 2)}\n`;
  const copy = replaceKeepingCopy(move.hostPath, next, `format-${pending.from}-${nameStamp(move.now())}`);
  return [`moved ${move.hostPath} to format ${last.to}: ${done.ran.map(({ says }) => says).join("; ")} (the old copy is ${copy})`];
}
