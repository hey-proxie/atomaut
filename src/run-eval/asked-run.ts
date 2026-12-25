/**
 * The checked command line of a run: the set it names, its key, the tickets `--only` chooses, and whether a whole run of that set is already stored.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
import { firstLine, parseArgs, USAGE } from "./command-line.ts";
import { parseKey, type KeySetting } from "./key.ts";
import { parseSet, type EvalEntry } from "./set.ts";
import { runPath, type Revision } from "./store.ts";

/** Where a set named without a path is read: `evals/sets/<name>.json` of this checkout. */
export const SETS_DIR = fileURLToPath(new URL("../../evals/sets/", import.meta.url));

/** Where results are stored, the commit the eval runs from and the token cap a run stops at (`tickets.evalTokenCap`). */
export type StoreOptions = Readonly<{ resultsDir: string; revision: Revision; tokenCap: number }>;

/** What a command line is checked with: the directory of the checked-in sets, the key's schema, and the store. */
type AskSetup = { setsDir?: string; schema: readonly SchemaEntry[]; store: StoreOptions };
/** What a command line names once its set is read: its options, the set's name, the set and the key. */
type NamedSet = { options: ReadonlyMap<string, string>; name: string; set: readonly EvalEntry[]; key: KeySetting | null };
/** What a run asks for, checked: the set's name, the key, the tickets it works, and its `--only` names. */
type Asked = { options: ReadonlyMap<string, string>; name: string; key: KeySetting | null; only: string[] | undefined; chosen: readonly EvalEntry[] };

/**
 * What a run asks for, checked in turn: the set, the key, and the tickets `--only` chooses; or the refusal that says why not.
 * @param argv the command line's arguments
 * @param setup the directory of the checked-in sets, the key's schema and the store
 */
export function askedRun(argv: readonly string[], setup: AskSetup): Asked | string {
  const named = askedSet(argv, setup);
  return typeof named === "string" ? named : choiceOf(named, setup.store);
}

/**
 * The command line's set and key, checked in turn, or why they are refused.
 * @param argv the command line's arguments
 * @param setup the directory of the checked-in sets and the key's schema
 */
function askedSet(argv: readonly string[], setup: AskSetup): NamedSet | string {
  const parsed = parseArgs(argv);
  if (typeof parsed === "string") return `REFUSED ${parsed}\n${USAGE}`;
  const { options, words } = parsed;
  if (words.length > 0) return `REFUSED unknown argument: ${words[0]}\n${USAGE}`;
  const name = options.get("set") as string;
  const set = readSet(name, setup.setsDir);
  if (typeof set === "string") return set;
  const key = keyOf(options, setup.schema);
  if (typeof key === "string") return key;
  return { options, name, set, key };
}

/**
 * The tickets `--only` chooses, and whether a whole run is already stored, or why the run is refused.
 * @param named the set the command line names, with its key
 * @param store where the results are kept
 */
function choiceOf(named: NamedSet, store: StoreOptions): Asked | string {
  const { options, name, set, key } = named;
  const only = options.get("only")?.split(",").filter(Boolean);
  const chosen = chosenOf(set, only);
  if (chosen.length === 0) return `REFUSED: --only names no ticket of ${name}`;
  const storedAt = runPath(store.resultsDir, name, { revision: store.revision, key });
  if (only === undefined && existsSync(storedAt) && !options.has("replace")) return `REFUSED: a run of ${name} at this sha is stored at ${storedAt}; pass --replace to run it again`;
  return { options, name, key, only, chosen };
}

/**
 * The tickets the run works: the whole set, or the ones `--only` names. PURE.
 * @param set the set's entries
 * @param only the tickets `--only` names, or `undefined` when every ticket of the set is chosen
 */
function chosenOf(set: readonly EvalEntry[], only: string[] | undefined): readonly EvalEntry[] {
  return only === undefined ? set : set.filter(({ ticket }) => only.includes(ticket));
}

/**
 * The set `name` names, or why it cannot be read.
 * @param name the set's name, or a path to it
 * @param setsDir the directory the checked-in sets are in, or `undefined` for this checkout's
 */
function readSet(name: string, setsDir: string | undefined): readonly EvalEntry[] | string {
  try {
    return parseSet(readFileSync(setFile(name, setsDir), "utf8"));
  } catch (error) {
    return `REFUSED: the set ${name} cannot be read: ${firstLine(error)}`;
  }
}

/**
 * The file a `--set` names: a path as given when it has a `/` or ends in `.json`, else the checked-in set of that name. PURE.
 * @param name the set's name, or a path to it
 * @param dir the directory the checked-in sets are in
 */
export const setFile = (name: string, dir: string = SETS_DIR): string => (name.includes("/") || name.endsWith(".json") ? name : join(dir, `${name}.json`));

/**
 * The key `--key` names, null when it names none, or why it is refused. PURE.
 * @param options the parsed arguments
 * @param schema the host file's settings that a key may name
 */
function keyOf(options: ReadonlyMap<string, string>, schema: readonly SchemaEntry[]): KeySetting | null | string {
  const text = options.get("key");
  if (text === undefined) return null;
  return parsedKey(text, schema);
}

/**
 * The key a `--key` value names, or why it is refused. PURE.
 * @param text the `--key` value
 * @param schema the host file's settings that a key may name
 */
function parsedKey(text: string, schema: readonly SchemaEntry[]): KeySetting | string {
  try {
    return parseKey(text, schema);
  } catch (error) {
    return `REFUSED ${firstLine(error)}`;
  }
}
