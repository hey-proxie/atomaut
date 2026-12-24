/**
 * The release-age check (HEY-203): which entries a pnpm lockfile adds that the hosts' release-age rule would refuse to install.
 *
 * pnpm 11 and later refuse a lockfile entry published less than `minimumReleaseAge` ago, and pnpm 12's built-in default is 1440 minutes. The hosts run pnpm 12, so
 * that is their rule, less the packages `minimumReleaseAgeExclude` names (HEY-208: our own `@hey-proxie/*` scope). CI installs with pnpm 10, which has no such rule, so nothing at merge time asked. This module asks, the same way the hosts do: for each entry the head lockfile
 * has and the base lockfile has not, when did the registry publish that version.
 *
 * ONLY NEW ENTRIES ARE ASKED ABOUT. An entry the base already holds was old enough when it merged, and it only gets older.
 * "COULD NOT ASK" IS NEVER "OLD ENOUGH": a registry that cannot answer makes the whole verdict `unreadable`.
 *
 * SELF-CONTAINED ON PURPOSE. The CI job runs `release-age-cli.ts` after installing `yaml` alone, so this file imports `yaml` and nothing of this repository.
 */
import { parse } from "yaml";

/** pnpm 11+'s built-in `minimumReleaseAge`, in minutes. The hosts apply it, and this repository overrides it only through `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. */
export const RELEASE_AGE_MINUTES = 1440;

const MINUTE_MS = 60_000;

/** How many versions are asked about at once: a stale clone can add hundreds of entries, and the registry is not to be hit with all of them together. */
const CONCURRENT_ASKS = 8;

/** How long a packument is kept, so a sweep every ten minutes reads the registry afresh: a version published since is in it, and a failed read is not kept. */
const PACKUMENT_TTL_MS = 5 * MINUTE_MS;

/** One `packages:` entry of a lockfile: its key (`name@version`), its name and version, and whether the registry can date it. */
export type LockEntry = Readonly<{ key: string; name: string; version: string; source: "registry" | "elsewhere" }>;

/** An entry the registry dates, with its publish time and the time the window ends for it, as ISO strings. */
export type Dated = Readonly<{ key: string; published: string; passesAt: string }>;

/** A registry that could not answer: why, and the network code of the error under it when it had one. */
export type Unreadable = Readonly<{ kind: "unreadable"; reason: string; code?: string }>;

/** An entry `minimumReleaseAgeExclude` exempts: its key and the pattern that matched. pnpm does not date it, so the registry is not asked. */
export type Excluded = Readonly<{ key: string; pattern: string }>;

/** What the check found: the entries held, the ones old enough, the ones exempt, the ones the registry does not date, or that the registry could not be read. */
export type Verdict = Unreadable | Readonly<{ kind: "clear" | "held"; held: readonly Dated[]; old: readonly Dated[]; excluded: readonly Excluded[]; notChecked: readonly string[] }>;

/** The registry's answer for one version: its ISO publish time, or `null` when it names none. Rejects when the registry cannot be read. */
export type PublishedAt = (name: string, version: string) => Promise<string | null>;

type Answer = Readonly<{ kind: "answer"; key: string; when: string | null }>;

/**
 * Check `head`'s lockfile against `base`'s at `now`: every new registry entry published less than `windowMinutes` ago is held. `base` and `head` are the lockfiles' texts, and `published` answers for the registry.
 * An entry the registry names no time for is not checked and never held, as pnpm reads no publish time for it either.
 * A new entry that `exclude` matches (see {@link isExcluded}) is not asked about and never held: pnpm does not date it either. It is reported under `excluded`.
 * @param args the lockfile texts, the registry, the clock in milliseconds, the exclude list, and the window in minutes (the hosts' rule when absent)
 * @param args.base the base lockfile's text
 * @param args.head the head lockfile's text
 * @param args.published the registry
 * @param args.now the clock, in milliseconds
 * @param args.exclude the patterns of `minimumReleaseAgeExclude`, none when absent
 * @param args.windowMinutes the window, in minutes
 * @returns the verdict
 */
export async function checkReleaseAge(args: { base: string; head: string; published: PublishedAt; now: number; exclude?: readonly string[]; windowMinutes?: number }): Promise<Verdict> {
  const { base, head, published, now, exclude = [], windowMinutes = RELEASE_AGE_MINUTES } = args;
  const added = newEntries(lockEntriesOf(base), lockEntriesOf(head));
  const excluded = added.flatMap((entry) => excludedOf(entry, exclude));
  const answers = await askAll(added.filter((entry) => entry.source === "registry" && !excluded.some(({ key }) => key === entry.key)), published);
  if ("kind" in answers) return answers;
  const dated = answers.flatMap(({ key, when }) => datedOf(key, when, windowMinutes));
  const held = dated.filter((entry) => Date.parse(entry.passesAt) > now);
  const undated = answers.filter(({ when }) => Number.isNaN(Date.parse(when ?? ""))).map(({ key }) => key);
  const elsewhere = added.filter((entry) => entry.source === "elsewhere").map((entry) => entry.key);
  return { kind: held.length > 0 ? "held" : "clear", held, old: dated.filter((entry) => !held.includes(entry)), excluded, notChecked: [...elsewhere, ...undated] };
}

/** The exemption of `entry` when `exclude` matches it and the registry would date it, as a one-item list; none otherwise. */
function excludedOf(entry: LockEntry, exclude: readonly string[]): Excluded[] {
  const pattern = entry.source === "registry" ? isExcluded(entry, exclude) : undefined;
  return pattern === undefined ? [] : [{ key: entry.key, pattern }];
}

/**
 * The `minimumReleaseAgeExclude` list of a `pnpm-workspace.yaml`. PURE. An absent file, an absent key, a list holding anything but strings and a file that is not YAML all give none: nothing is exempt, so more is held.
 * @param workspaceYaml the file's text, or none when the revision has no such file
 * @returns the patterns
 */
export function excludeListOf(workspaceYaml: string | null | undefined): readonly string[] {
  const list = parsedOrNull(workspaceYaml ?? "")?.minimumReleaseAgeExclude;
  return Array.isArray(list) && list.every((item) => typeof item === "string") ? (list as string[]) : [];
}

/** The top-level map of the YAML `text`, or `null` when it is not one or does not parse. */
function parsedOrNull(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The pattern of `patterns` that exempts `entry`, or none. PURE. pnpm's forms are understood: a bare name (`minimatch`), a name glob in which `*` matches any run of characters (`@hey-proxie/*`), and
 * `name@1.2.3` or `name@1.2.3 || 1.2.4` for exact versions. Any other form matches nothing, so an unreadable pattern holds more and never less.
 * @param entry the lockfile entry
 * @param patterns the `minimumReleaseAgeExclude` patterns
 */
export function isExcluded(entry: LockEntry, patterns: readonly string[]): string | undefined {
  return patterns.find((pattern) => matchesPattern(entry, pattern));
}

/** Whether `pattern` exempts `entry`: a name or name glob alone, or a name with `||`-separated exact versions. */
function matchesPattern(entry: LockEntry, pattern: string): boolean {
  const at = pattern.indexOf("@", 1);
  const name = at === -1 ? pattern : pattern.slice(0, at);
  if (!/^(@[\w.*-]+\/)?[\w.*-]+$/.test(name) || !globMatches(name, entry.name)) return false;
  return at === -1 || pattern.slice(at + 1).split("||").map((version) => version.trim()).includes(entry.version);
}

/** Whether `name` matches `glob`, in which only `*` is special and stands for any run of characters. */
function globMatches(glob: string, name: string): boolean {
  const escaped = glob.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${escaped.join(".*")}$`).test(name);
}

/**
 * The answers for `entries`, asked {@link CONCURRENT_ASKS} at a time, or the first registry failure in the entries' order.
 * @param entries the entries still to ask about
 * @param published the registry
 * @param done the answers so far
 */
async function askAll(entries: readonly LockEntry[], published: PublishedAt, done: readonly Answer[] = []): Promise<readonly Answer[] | Unreadable> {
  if (entries.length === 0) return done;
  const batch = await Promise.all(entries.slice(0, CONCURRENT_ASKS).map((entry) => answerFor(entry, published)));
  const failure = batch.find((answer): answer is Unreadable => answer.kind === "unreadable");
  return failure ?? askAll(entries.slice(CONCURRENT_ASKS), published, [...done, ...(batch as Answer[])]);
}

/**
 * The registry's answer for `entry`, or the failure that says it could not be read.
 * @param entry the lockfile entry to ask the registry about
 * @param published the registry
 */
async function answerFor(entry: LockEntry, published: PublishedAt): Promise<Answer | Unreadable> {
  try {
    return { kind: "answer", key: entry.key, when: await published(entry.name, entry.version) };
  } catch (error) {
    return { kind: "unreadable", reason: `${entry.key}: ${errorText(error)}`, ...codeOf(error) };
  }
}

/**
 * The dated entry for `key` published `when`, or none when the registry names no valid time: such an entry is not checked.
 * @param key the entry's key
 * @param when its publish time, as the registry gave it
 * @param windowMinutes the window, in minutes
 */
function datedOf(key: string, when: string | null, windowMinutes: number): Dated[] {
  const time = Date.parse(when ?? "");
  return Number.isNaN(time) ? [] : [{ key, published: new Date(time).toISOString(), passesAt: new Date(time + windowMinutes * MINUTE_MS).toISOString() }];
}

/** The entries of `head` whose key `base` does not hold. PURE. */
export function newEntries(base: readonly LockEntry[], head: readonly LockEntry[]): readonly LockEntry[] {
  const had = new Set(base.map((entry) => entry.key));
  return head.filter((entry) => !had.has(entry.key));
}

/**
 * The entries of the `packages:` map of the lockfile `text`, in the file's order. An empty or absent map gives none.
 * An entry is the registry's when its resolution carries an `integrity` and no `tarball`, `directory` or `repo`, and its scope is not `@jsr`.
 * @param text the lockfile's YAML
 * @returns its entries
 */
export function lockEntriesOf(text: string): readonly LockEntry[] {
  const lock: unknown = parse(text);
  const packages = (lock as { packages?: Record<string, { resolution?: Record<string, unknown> }> } | null)?.packages ?? {};
  return Object.entries(packages).map(([key, value]) => entryOf(key, value?.resolution ?? {}));
}

/** The entry for the `packages:` `key` whose `resolution` is given. */
function entryOf(key: string, resolution: Record<string, unknown>): LockEntry {
  const at = key.lastIndexOf("@");
  const notRegistry = ["tarball", "directory", "repo"].some((field) => resolution[field] !== undefined) || /^@jsr\/|@(file|link|https?):/.test(key);
  const fromRegistry = typeof resolution.integrity === "string" && !notRegistry;
  return { key, name: key.slice(0, at), version: key.slice(at + 1), source: fromRegistry ? "registry" : "elsewhere" };
}

/**
 * The lines that say a verdict: each held entry with its publish time, and the time from which a rerun passes.
 * @param verdict what the check found
 * @param windowMinutes the window the lines name, the hosts' rule when absent
 * @returns the lines, one for each held entry, then the rerun time, the entries excluded, the entries not checked and a count
 */
export function verdictLines(verdict: Verdict, windowMinutes: number = RELEASE_AGE_MINUTES): readonly string[] {
  if (verdict.kind === "unreadable") return [`could not read the registry (${verdict.code ?? "no code"}): ${verdict.reason}`];
  const lines = verdict.held.map((entry) => `held: ${entry.key} was published ${entry.published}, inside the ${windowMinutes}-minute release-age window; it passes at ${entry.passesAt}`);
  const rerun = verdict.held.map((entry) => entry.passesAt).sort().at(-1);
  const unchecked = verdict.notChecked.map((key) => `not checked: ${key} does not come from registry.npmjs.org, or the registry names no publish time for it`);
  const exempt = verdict.excluded.map((entry) => `excluded: ${entry.key} matches minimumReleaseAgeExclude "${entry.pattern}"`);
  const count = `${verdict.held.length} held, ${verdict.old.length} old enough, ${verdict.excluded.length} excluded, ${verdict.notChecked.length} not checked`;
  return [...lines, ...(rerun === undefined ? [] : [`a rerun passes from ${rerun}`]), ...exempt, ...unchecked, count];
}

/**
 * The registry's `time[<version>]`, from the full packument of the package, one request for each name for {@link PACKUMENT_TTL_MS}. A packument that cannot be read is not kept, and one that names no time
 * for a version the lockfile holds rejects: an entry that was asked about and not answered is never "old enough".
 * @param fetchJson the network, a seam for a test: the parsed JSON at a URL, rejecting when it cannot be read
 * @param registry the registry's address
 * @param now the clock, in milliseconds
 * @returns the lookup
 */
export function registryPublishedAt(fetchJson: (url: string) => Promise<unknown> = fetchRegistryJson, registry = "https://registry.npmjs.org", now: () => number = Date.now): PublishedAt {
  const read = packumentReader(fetchJson, registry, now);
  return async (name, version) => {
    const published = ((await read(name)) as { time?: Record<string, string> } | null)?.time?.[version];
    if (published === undefined) throw new Error(`the registry names no publish time for ${name}@${version}`);
    return published;
  };
}

/**
 * The reader of packuments, which keeps each for {@link PACKUMENT_TTL_MS} and forgets one that failed.
 * @param fetchJson the network
 * @param registry the registry's address
 * @param now the clock, in milliseconds
 */
function packumentReader(fetchJson: (url: string) => Promise<unknown>, registry: string, now: () => number): (name: string) => Promise<unknown> {
  const kept = new Map<string, { at: number; read: Promise<unknown> }>();
  return (name) => {
    const held = kept.get(name);
    if (held !== undefined && now() - held.at < PACKUMENT_TTL_MS) return held.read;
    const read = fetchJson(`${registry}/${name.replace("/", "%2F")}`);
    kept.set(name, { at: now(), read });
    read.catch(() => kept.delete(name));
    return read;
  };
}

/** The JSON at `url`, rejecting on a status that is not 2xx or after 30 seconds. */
async function fetchRegistryJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/** The message of `error`, whatever was thrown. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The network code of `error`, as `ETIMEDOUT`, which `fetch` keeps on `cause`, so `dependabot-auto`'s infrastructure rerun can read an outage from the log.
 * @param error what a registry read threw
 * @returns the code, or none
 */
function codeOf(error: unknown): { code?: string } {
  const code = (error as { code?: unknown; cause?: { code?: unknown } } | null)?.code ?? (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" ? { code } : {};
}
