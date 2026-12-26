import type { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import type { PluginCheck } from "../../plugins/manifest.types.ts";

/** The failing rows the board has said, by `<plugin>/<row>`, with the detail said of each. */
export type Said = Readonly<Record<string, string>>;

/** The checks of each plugin run this time, by the plugin's name. */
export type PluginRows = Readonly<Record<string, readonly PluginCheck[]>>;

/** Where each line of a change is written. */
export type LineLog = (line: string) => void;

/** One check to note against what was said: its plugin, the check, what was said, and the lines written so far. */
export type CheckNote = { plugin: string; check: PluginCheck; said: Said; lines: string[] };

/** What is said of a change of rows, and what the record holds after it. */
export type RowChanges = Readonly<{ lines: readonly string[]; said: Said }>;

/** Where a run of the checks says what it found: the log, and the rule of repeated reads for the plugins not checked. */
export type RowSinks = Readonly<{ log: LineLog; reads: Pick<RepeatedReads, "missed" | "answered"> }>;
