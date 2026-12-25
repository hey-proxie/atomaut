/**
 * The format number of `host.json` and the numbered migrations that change its shape (HEY-399, ADR 0032). `formatVersion` absent means 1. An added setting takes no number; a rename, a move or a removal
 * is one entry of {@link HOST_MIGRATIONS}, run once at update by the new release's code. An entry waits while a run holds a version that cannot read the new form, since that run reads the file at once.
 */
import { lstatSync, readFileSync } from "node:fs";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/release-tag.ts";
import { versionNameOf } from "../../lib/version-folder-name.ts";
import { hostFileRefusal } from "../host/host-file-paths.ts";
import { nameStamp, replaceKeepingCopy } from "../write-atomic.ts";
import { planHostFix } from "./migrate-host.ts";

/** A key a migration takes out of the file, and the key that replaces it. */
export type Rename = Readonly<{ from: string; to: string }>;

export type FormatChange = Readonly<{ kind: "unchanged" } | { kind: "changed"; text: string } | { kind: "refused"; reason: string }>;

export type HostMigration = Readonly<{
  /** The format number the file has once this entry ran. */
  to: number;
  /** One line for the update's log. */
  says: string;
  /** The first release that reads the new form. */
  readableFrom: string;
  /** Each old key this release's readers no longer read. */
  removes: readonly Rename[];
  change: (text: string) => Promise<FormatChange>;
}>;

/** Migration 2: the old keys that `tickets.providers` replaced (A11-144) move into their blocks. They are still read, so it removes none. */
async function moveIntoProviderBlocks(text: string): Promise<FormatChange> {
  const fix = await planHostFix(text);
  if (fix.kind === "nothing") return { kind: "unchanged" };
  return fix.kind === "refused" ? fix : { kind: "changed", text: fix.text };
}

export const HOST_MIGRATIONS: readonly HostMigration[] = [
  { to: 2, says: "old keys are in their tickets.providers blocks", readableFrom: "v0.263.0", removes: [], change: moveIntoProviderBlocks },
];

/** The number this release writes. */
export const FORMAT_VERSION = HOST_MIGRATIONS[HOST_MIGRATIONS.length - 1].to;

/**
 * The format number of a parsed host file: 1 when it names none, and null when what it names is not a whole number of 1 or more.
 * @param host the parsed host file
 */
export function formatOf(host: unknown): number | null {
  const named = (host as { formatVersion?: unknown } | null)?.formatVersion;
  if (named === undefined) return 1;
  return Number.isInteger(named) && (named as number) >= 1 ? (named as number) : null;
}

/** What a run of the migrations is given: the file, the version folders the runs hold (null when the queue cannot be read), the clock and where warnings go. */
export type HostFormatMove = Readonly<{
  hostPath: string;
  heldRoots: () => readonly string[] | null;
  now: () => Date;
  warn: (line: string) => void;
  migrations?: readonly HostMigration[];
}>;

/** The file as it was read, and the entries above its number. */
type Pending = Readonly<{ text: string; from: number; entries: readonly HostMigration[] }>;
type Applied = Readonly<{ text: string; ran: readonly HostMigration[] }>;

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
  } catch (err) {
    move.warn(`atomaut update: ${move.hostPath} was not migrated: ${messageOf(err)}`);
    return [];
  }
}

function pendingOf({ hostPath, warn, migrations = HOST_MIGRATIONS }: HostFormatMove): Pending | null {
  if (lstatSync(hostPath, { throwIfNoEntry: false }) === undefined) return null;
  const refusal = hostFileRefusal(hostPath);
  if (refusal !== null) {
    warn(`atomaut update: the host file was not migrated: ${refusal}`);
    return null;
  }
  const text = readFileSync(hostPath, "utf8");
  const from = formatOf(JSON.parse(text));
  if (from === null) {
    warn(`atomaut update: the host file was not migrated: formatVersion in ${hostPath} is not a whole number of 1 or more`);
    return null;
  }
  const entries = migrations.filter(({ to }) => to > from);
  return entries.length === 0 ? null : { text, from, entries };
}

/** The file with each entry applied up to the first that has to wait or is refused; later ones wait behind it. */
async function applied({ text: before, entries }: Pending, move: HostFormatMove): Promise<Applied> {
  const held = attempt(move.heldRoots);
  const roots = held.ok ? held.value : null;
  let text = before;
  const ran: HostMigration[] = [];
  for (const migration of entries) {
    const wait = waitFor(migration, roots);
    const change: FormatChange = wait === null ? await migration.change(text) : { kind: "refused", reason: wait };
    if (change.kind === "refused") {
      move.warn(`atomaut update: the host file was not migrated to format ${migration.to}: ${change.reason}`);
      break;
    }
    if (change.kind === "changed") text = change.text;
    ran.push(migration);
  }
  return { text, ran };
}

/** Why `migration` cannot run yet, or null when every held version reads its new form. A folder that names no release cannot be told, so it counts as one that does not. */
function waitFor({ readableFrom }: HostMigration, roots: readonly string[] | null): string | null {
  if (roots === null) return "the queue cannot be read, so it waits; the next update tries again";
  const older = roots.filter((root) => !reads(versionNameOf(root), readableFrom));
  return older.length === 0 ? null : `it waits for the runs on ${older.join(", ")}, which may not read the new form (${readableFrom} and later do); the next update tries again`;
}

const reads = (version: string | null, from: string): boolean => version !== null && isReleaseTag(version) && compareReleaseTags(version, from) >= 0;

/** Write the applied entries and their number in one write, unless the file changed since it was read. */
function written({ text: before, from }: Pending, { text, ran }: Applied, { hostPath, now, warn }: HostFormatMove): string[] {
  const last = ran.at(-1);
  if (last === undefined) return [];
  if (readFileSync(hostPath, "utf8") !== before) {
    warn(`atomaut update: ${hostPath} changed while it was migrated, so nothing was written; the next update tries again`);
    return [];
  }
  const next = `${JSON.stringify({ ...JSON.parse(text), formatVersion: last.to }, null, 2)}\n`;
  const copy = replaceKeepingCopy(hostPath, next, `format-${from}-${nameStamp(now())}`);
  return [`moved ${hostPath} to format ${last.to}: ${ran.map(({ says }) => says).join("; ")} (the old copy is ${copy})`];
}
