import type { PluginEntry, PluginHealth } from "../../plugins/health-report/health.types.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import type { ProviderBlock } from "../../ticket-mode/providers/providers.ts";
import type { TicketSettings } from "../../ticket-mode/settings/index.types.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import type { Check } from "./rows/check-row.types.ts";

/** The machine checks a provider's row summarises beside its plugin's own rows. */
export type Machine = Readonly<{ terminal: readonly Check[] }>;

/** Summarises the rows of one plugin entry into the rows its provider's section shows. */
export type RowsSummary = (entry: PluginEntry | undefined, rows: readonly Check[]) => Check[];

/** What the repository's place is read for: whether the host declares no project, and the doctor's dependencies. */
export type PlaceAsk = { noProject: boolean; deps: DoctorDependencies };

/** What the report's sections are built from: the settings, the plugin health, the terminal's checks and the doctor's dependencies. */
export type SectionsAsk = { settings: TicketSettings | null; health: PluginHealth; terminal: readonly Check[]; deps: DoctorDependencies };

/** What the plugin sections are built from: the settings, the plugin health, the doctor's dependencies and the machine checks. */
export type PluginSectionsInput = Readonly<{ settings: TicketSettings; health: PluginHealth; deps: DoctorDependencies } & Machine>;

/** Builds one provider's summary for a block, beside the machine checks it is given when none plugin runs. */
export type BlockSummariser = (block: ProviderBlock, machine?: readonly Check[]) => RowsSummary;

/** What a provider's row is built from: its settings, its block, the checks it summarises and the plugin catalog. */
export type ProviderRowInput = { settings: TicketSettings; block: ProviderBlock; wrapped: readonly Check[]; catalog: Catalog };

/** Builds the row a concern's plugin gets, from the plugin it names and that plugin's rows. */
export type ConcernSummary = (named: PluginEntry | undefined, rows: readonly Check[]) => Check[];
