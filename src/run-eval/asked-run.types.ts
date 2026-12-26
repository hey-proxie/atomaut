/**
 * Types of `asked-run.ts`: where results are stored, and what a command line is checked into, named, and asks for.
 */
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
import type { KeySetting } from "./key.types.ts";
import type { EvalEntry } from "./set.types.ts";
import type { Revision } from "./store.types.ts";

/** Where results are stored, the commit the eval runs from and the token cap a run stops at (`tickets.evalTokenCap`). */
export type StoreOptions = Readonly<{ resultsDir: string; revision: Revision; tokenCap: number }>;

/** What a command line is checked with: the directory of the checked-in sets, the key's schema, and the store. */
export type AskSetup = { setsDir?: string; schema: readonly SchemaEntry[]; store: StoreOptions };
/** What a command line names once its set is read: its options, the set's name, the set and the key. */
export type NamedSet = { options: ReadonlyMap<string, string>; name: string; set: readonly EvalEntry[]; key: KeySetting | null };
/** What a run asks for, checked: the set's name, the key, the tickets it works, and its `--only` names. */
export type Asked = { options: ReadonlyMap<string, string>; name: string; key: KeySetting | null; only: string[] | undefined; chosen: readonly EvalEntry[] };
