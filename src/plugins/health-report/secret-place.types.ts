import type { BlockReport } from "../../ticket-mode/providers/setting-reads.types.ts";
import type { CatalogPlugin } from "../manifest.types.ts";
/** Why the page does not take a secret, as a sentence that ends in what to do instead. */
export type NotEntered = Readonly<{ why: string }>;

/** Where a secret goes: a file or a Keychain service, as the setting holds or defaults it (a path may start `~`), and whether the setting already holds it. */
export type SecretPlace = Readonly<{ kind: "path" | "keychain"; place: string; held: boolean }>;


/** What a secret place is worked out from: the plugin's block report and the platform it runs on. */
export type SecretPlaceOptions = { report: BlockReport; platform: string };

/** What a held or fallback secret place is worked out from: the plugin, its setting, the block report and the commands. */
export type HeldOrFallbackInput = Readonly<{ plugin: CatalogPlugin; setting: string; report: BlockReport; kind: SecretPlace["kind"]; setCommand: string | undefined; command: string }>;

/** Where a setting's secret is pointed: the setting, its value and the key that holds it. */
export type SettingPointer = Readonly<{ setting: string; value: unknown; key: string }>;
