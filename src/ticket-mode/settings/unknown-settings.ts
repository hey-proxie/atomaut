// @ts-check
/**
 * The settings of the host file this version does not know (HEY-399). Every version that is running reads one `host.json`, so a command or a board ignores a setting a newer version
 * added, and the strict readers judge what is left. What is known is what the schema describes, which config-schema.test.ts holds equal to what the strict readers read, and the few names below that have no row.
 * It imports the schema and the registry, never `providers.ts`, which imports it. PURE.
 */
import { schemaOf } from "../../plugins/schema.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { KEYS as MONITORING_KEYS } from "./monitoring-settings.ts";

/** A block read straight from the file (`liaison/seat.ts`, `liaison/seat-memory.ts`), with no schema row, since each row is one of the Settings page's. It is known as a whole. */
const UNDESCRIBED_BLOCKS = ["tickets.liaison"];

/**
 * The described keys as a tree of their segments. A node with no segment under it is a whole value: nothing inside it is judged. `*` stands for any one name (`<name>`, `<role>`),
 * and `[]` for a list item.
 */
export type KnownTree = ReadonlyMap<string, KnownTree>;

type Grown = Map<string, Grown>;

const ANY = "*";
const ITEM = "[]";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The host file without the settings this version does not know, and their dotted names. */
export type KnownHostFile = Readonly<{ host: unknown; unknown: readonly string[] }>;

/**
 * The parsed host file without the settings under `tickets` this version does not know. A file that has none is answered as it is. A name that starts with `_` is prose, and stays.
 * @param host the parsed host file
 * @param catalog the registry whose plugins' settings are known
 */
export function knownHostFile(host: unknown, catalog: Catalog = defaultCatalog()): KnownHostFile {
  if (!isObject(host) || !isObject(host.tickets)) return { host, unknown: [] };
  const unknown: string[] = [];
  const tickets = knownValue(host.tickets, { node: hostTreeOf(catalog).get("tickets") as KnownTree, at: "tickets", unknown });
  return unknown.length === 0 ? { host, unknown } : { host: { ...host, tickets }, unknown };
}

const memo = new WeakMap<Catalog, KnownTree>();

/**
 * What this version knows of the host file, with the plugins of `catalog`.
 * @param catalog the registry whose plugins' settings are known
 */
export function hostTreeOf(catalog: Catalog = defaultCatalog()): KnownTree {
  const held = memo.get(catalog);
  if (held !== undefined) return held;
  const rows = schemaOf(catalog).filter(({ file }) => file === "host.json").flatMap(({ key, also }) => [key, ...(also ?? [])]);
  const tree = knownTreeOf([...rows, ...UNDESCRIBED_BLOCKS, ...[...MONITORING_KEYS].map((key) => `tickets.monitoring.${key}`)]);
  memo.set(catalog, tree);
  return tree;
}

/**
 * The tree of `keys`, each a dotted path as the schema writes it.
 * @param keys the described keys
 */
export function knownTreeOf(keys: Iterable<string>): KnownTree {
  const root: Grown = new Map();
  for (const key of keys) grow(root, segmentsOf(key));
  return root;
}

/** Adds the path `segments` to `node`. */
function grow(node: Grown, segments: readonly string[]): void {
  const [segment, ...rest] = segments;
  if (segment === undefined) return;
  const name = segment.startsWith("<") ? ANY : segment;
  const next = node.get(name) ?? new Map();
  node.set(name, next);
  grow(next, rest);
}

/** The segments of a key or of a setting's dotted name `dotted`: a list item is a segment of its own. */
function segmentsOf(dotted: string): string[] {
  return dotted.replace(/\[\d*\]/g, `.${ITEM}`).split(".");
}

/**
 * Whether a tree describes the setting `name`, or holds it inside a whole value.
 * @param tree the described keys
 * @param name a setting's dotted name
 */
export function knowsName(tree: KnownTree, name: string): boolean {
  const [first, ...rest] = segmentsOf(name);
  const top = childOf(tree, first);
  return top !== undefined && walks(top, rest);
}

const childOf = (node: KnownTree, segment: string): KnownTree | undefined => node.get(segment) ?? node.get(ANY);

/** Whether `segments` are described under `node`, or `node` is a whole value that holds them. */
function walks(node: KnownTree, segments: readonly string[]): boolean {
  const [segment, ...rest] = segments;
  if (segment === undefined || node.size === 0) return true;
  const next = childOf(node, segment);
  return next !== undefined && walks(next, rest);
}

type Place = Readonly<{ node: KnownTree; at: string; unknown: string[] }>;

/** `value` without what `place` does not describe. A value of another shape than the described one is left for its reader to refuse. */
function knownValue(value: unknown, place: Place): unknown {
  const { node, at, unknown } = place;
  if (node.size === 0) return value;
  const item = node.get(ITEM);
  if (item !== undefined) return Array.isArray(value) ? value.map((entry, index) => knownValue(entry, { node: item, at: `${at}[${index}]`, unknown })) : value;
  return isObject(value) ? knownBlock(value, place) : value;
}

function knownBlock(block: Readonly<Record<string, unknown>>, place: Place): Record<string, unknown> {
  return Object.fromEntries(Object.entries(block).flatMap((entry) => knownEntry(entry, place)));
}

/** The `entry` without what `place` does not describe, or nothing when it does not describe the name. */
function knownEntry(entry: readonly [string, unknown], place: Place): [string, unknown][] {
  const [[name, value], { node, at, unknown }] = [entry, place];
  if (name.startsWith("_")) return [[name, value]];
  const next = childOf(node, name);
  if (next !== undefined) return [[name, knownValue(value, { node: next, at: `${at}.${name}`, unknown })]];
  unknown.push(`${at}.${name}`);
  return [];
}
