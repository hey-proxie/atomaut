/**
 * The due-index (a11ign/a11ign#5043, design item 4): THE INSTANTS A DATED WAIT COMES DUE, KEPT WHERE A TICK CAN READ THEM WITHOUT GITHUB.
 *
 * `Not-before:`, `Fleet-hold-until:` and the aged-backlog order are date comparisons on a row body already parsed. Today each is seen because the
 * tick re-reads the row lists; once a repository with no event is served from the cache, a row whose date passed at 16:20Z must still be seen at
 * 16:20Z, not at the next reconcile. The gate writes each repository's instants here and the tick asks which repositories had one pass since it
 * last looked. NOTHING CALLS THIS YET: the wiring is a later row, so this module is pure apart from the one file it is handed.
 *
 * THE CLOCK IS AN ARGUMENT, never read here, so a test injects it and a caller cannot be given a different "now" than the one it measured.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DueEntry, DueIndex, DueIndexRead, DueReposInput, ParsedIndexJson, ParsedIndexShape, WriteDueIndexInput } from "./due-index.types.ts";

export const DUE_KINDS = ["not-before", "fleet-hold-until", "aged-backlog"] as const;

const VERSION = 1;

const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : Number(left > right));

const isEntry = (candidate: unknown): candidate is DueEntry => {
  if (typeof candidate !== "object" || candidate === null) return false;
  const { number, dueAtMs, kind } = candidate as Record<string, unknown>;
  return Number.isSafeInteger(number) && typeof dueAtMs === "number" && Number.isFinite(dueAtMs) && (DUE_KINDS as readonly unknown[]).includes(kind);
};

/**
 * Never throws: a missing file is an empty index, anything unreadable or malformed is `corrupt` with the reason.
 * @param path the due-index file to read
 */
export const readDueIndex = (path: string): DueIndexRead => {
  const text = readIndexText(path);
  return typeof text === "string" ? indexFromText(text) : text;
};

function readIndexText(path: string): string | DueIndexRead {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing", index: {} };
    return { status: "corrupt", index: null, reason: `unreadable: ${(error as Error).message}` };
  }
}

function indexFromText(text: string): DueIndexRead {
  const parsed = parseIndexJson(text);
  if ("reason" in parsed) return { status: "corrupt", index: null, reason: parsed.reason };
  return indexFromParsed(parsed.value);
}

function parseIndexJson(text: string): ParsedIndexJson {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { reason: `not JSON: ${(error as Error).message}` };
  }
}

function indexFromParsed(parsed: unknown): DueIndexRead {
  const repos = (parsed as ParsedIndexShape | null)?.repos;
  const isMalformedIndex = (parsed as ParsedIndexShape | null)?.version !== VERSION || typeof repos !== "object" || repos === null || Array.isArray(repos);
  if (isMalformedIndex) {
    return { status: "corrupt", index: null, reason: `not a version ${VERSION} due-index` };
  }
  return indexOfRepos(repos);
}

function indexOfRepos(repos: object): DueIndexRead {
  const index: DueIndex = {};
  for (const [repository, entries] of Object.entries(repos)) {
    if (!Array.isArray(entries) || !entries.every(isEntry)) return { status: "corrupt", index: null, reason: `malformed entries for ${repository}` };
    index[repository] = entries.map(({ number, dueAtMs, kind }) => ({ number, dueAtMs, kind }));
  }
  return { status: "ok", index };
}

/**
 * REPLACES `repo`'s entries (a row that left the lists leaves the index) and keeps every other repository's. The file is written whole to a
 * sibling and renamed over, so a reader sees the old index or the new one, never half of either. A corrupt file is started afresh: the other
 * repositories' entries in it were unreadable, and each is rewritten by its own next gate pass.
 * @param args the file, the repository and its entries
 * @param args.path the due-index file written
 * @param args.repo the repository whose entries are replaced
 * @param args.entries its new instants; an empty list removes the repository
 */
export const writeDueIndex = ({ path, repo, entries }: WriteDueIndexInput): void => {
  const bad = entries.find((entry) => !isEntry(entry));
  if (bad !== undefined) throw new TypeError(`writeDueIndex: not a due entry: ${JSON.stringify(bad)}`);
  const { index } = readDueIndex(path);
  const repos: DueIndex = { ...index };
  if (entries.length === 0) delete repos[repo];
  else repos[repo] = entries.map(({ number, dueAtMs, kind }) => ({ number, dueAtMs, kind }));
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.${process.pid}.tmp`;
  writeFileSync(partial, `${JSON.stringify({ version: VERSION, repos })}\n`);
  renameSync(partial, path);
};

/**
 * The repositories with an instant in (`afterMs`, `nowMs`]: after the previous tick looked and not after now. An instant exactly at `afterMs` was
 * seen by that tick; one exactly at `nowMs` is due. With no `afterMs` (the first tick) every instant not after now counts, once. Distinct, sorted.
 * @param args the index and the two instants
 * @param args.index the entries by repository
 * @param args.afterMs the instant the previous tick looked, or none on the first tick
 * @param args.nowMs the instant now, in milliseconds
 */
export const dueRepos = ({ index, afterMs, nowMs }: DueReposInput): string[] =>
  Object.entries(index)
    .filter(([, entries]) => entries.some((entry) => entry.dueAtMs <= nowMs && (afterMs === undefined || afterMs === null || entry.dueAtMs > afterMs)))
    .map(([repository]) => repository)
    .toSorted(compareCodeUnits);
