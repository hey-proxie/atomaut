/**
 * Types of `herdr-upkeep-rows.ts` and its test: the stand-in herdr a run reads, what one run found, and what `main` returns.
 * @module
 */
import type { Check } from "../doctor/rows/check-row.types.ts";
import type { HerdrUpkeep } from "../herdr-upkeep.types.ts";
import type { world } from "./herdr-upkeep-fixture.ts";
import type { Start } from "./herdr-upkeep-fixture.types.ts";

/** The stand-in herdr a run reads and changes: what `world` builds. */
export type World = ReturnType<typeof world>;

/** What one run read: the row before upkeep, what upkeep said and failed at, the row after it, and the stand-in it ran on. */
export type Reading = Readonly<{ before: readonly Check[]; after: readonly Check[]; upkeep: HerdrUpkeep; stand: World }>;

/** What `main` returned and said: its exit code, and each line it printed or reported as an error. */
export type MainOutcome = { code: number; said: string[] };

/** A plugin entry `plugins.json` lists, identified by its manifest id `plugin_id`. */
export type ListedPlugin = { plugin_id: string };

/** The options of `main`: where its output goes (the console by default), and the state a test lays over the Mac's recorded state. */
export type MainOptions = Readonly<{ out?: Pick<Console, "log" | "error">; start?: Start }>;
