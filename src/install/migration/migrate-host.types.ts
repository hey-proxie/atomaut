import type { AliasRead } from "../../ticket-mode/providers/setting-reads.types.ts";
import type { writeAtomic } from "../write-atomic.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import type { resolveProviders } from "../../ticket-mode/providers/providers.ts";

/** A host file as it is read from disk: any JSON object, keyed by name. */
export type Host = Record<string, unknown>;

/** What `doctor --fix` does with a host file, decided before anything is written. */
export type HostFix =
  | Readonly<{ kind: "nothing"; reason: string }>
  | Readonly<{ kind: "refused"; reason: string }>
  | Readonly<{ kind: "move"; text: string; moves: readonly AliasRead[]; lines: readonly string[] }>;

/** The host file after the moves, and the moves made to reach it. */
export type MigratedHost = Readonly<{ host: Host; moves: readonly AliasRead[] }>;

/** The resolved blocks of a host file, and the plugin catalog the moves are checked against. */
export type MoveContext = Readonly<{ blocks: ReturnType<typeof resolveProviders>["blocks"]; catalog: Catalog }>;

/** The object that holds an old key, and the key's name in that object. */
export type KeyHolder = { holder: Host; key: string };

/** What writing a host-file move takes: the migrated text, the file's mode, the time, and the writer. */
export type WriteFixOptions = { after: string; mode: number; now: Date; write?: typeof writeAtomic };
