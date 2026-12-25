// @ts-check
/**
 * Which runs read the host file on a version that does not know a key being set (HEY-399): versions up to v0.468.0 refuse the whole file over a plugin setting they do not know,
 * so `config` names them before the key is written.
 */
import { versionNameOf } from "../../lib/version-folder-name.ts";
import type { HeldRun } from "../queue/queue-pins.ts";
import { type KnownTree, knowsName } from "../settings/unknown-settings.ts";

export type NamedRun = Readonly<{ run: string; version: string }>;

/** The runs whose version does not know the key, and those whose version cannot be read; each list is left out when empty. */
export type RunKnowledge = Readonly<{ runsWithoutIt?: readonly NamedRun[]; runsNotRead?: readonly NamedRun[] }>;

/** The runs that hold a version, the folder the board itself runs from, what this version knows, and what a folder's version knows. */
export type RunKnowledgeSources = Readonly<{ runs: readonly HeldRun[]; ownRoot: string; known: KnownTree; settingsOf: (root: string) => Promise<KnownTree | null> }>;

/**
 * The runs to name for a set of `key` to `value`. A run on the board's own folder knows what the board knows, and is skipped.
 * @param sources the runs and what each version knows
 * @param key the dotted path being set
 * @param value the value it is set to
 */
export async function runKnowledge(sources: RunKnowledgeSources, key: string, value: unknown): Promise<RunKnowledge> {
  const keys = keysSet(key, value, sources.known);
  const others = sources.runs.filter(({ toolRoot }) => toolRoot !== sources.ownRoot.replace(/\/+$/, ""));
  const read = await settingsByRoot(others, sources.settingsOf);
  const namedWhere = (matches: (settings: KnownTree | null) => boolean) => others.filter(({ toolRoot }) => matches(read.get(toolRoot) ?? null)).map(namedOf);
  return listed(namedWhere((settings) => settings !== null && !keys.every((set) => knowsName(settings, set))), namedWhere((settings) => settings === null));
}

/**
 * The keys a set writes: the key itself, and each key inside an object or list value that this version describes. PURE.
 * @param key the dotted path being set
 * @param value the value it is set to
 * @param known what this version knows
 */
function keysSet(key: string, value: unknown, known: KnownTree): string[] {
  if (typeof value !== "object" || value === null) return [key];
  const inside = Object.entries(value).flatMap(([name, part]) => {
    const at = Array.isArray(value) ? `${key}[${name}]` : `${key}.${name}`;
    return knowsName(known, at) ? keysSet(at, part, known) : [];
  });
  return [key, ...inside];
}

/** What the folder of each of `runs` knows, as `settingsOf` reads it, each folder read once. */
async function settingsByRoot(runs: readonly HeldRun[], settingsOf: RunKnowledgeSources["settingsOf"]): Promise<ReadonlyMap<string, KnownTree | null>> {
  const roots = [...new Set(runs.map(({ toolRoot }) => toolRoot))];
  return new Map(await Promise.all(roots.map(async (root) => [root, await settingsOf(root)] as const)));
}

const namedOf = ({ run, toolRoot, toolVersion }: HeldRun): NamedRun => ({ run, version: toolVersion ?? versionNameOf(toolRoot) ?? "unknown version" });

const listed = (without: readonly NamedRun[], notRead: readonly NamedRun[]): RunKnowledge =>
  ({ ...(without.length === 0 ? {} : { runsWithoutIt: without }), ...(notRead.length === 0 ? {} : { runsNotRead: notRead }) });
