import type { Stand } from "../../test/fixtures.types.ts";
import type { SettingsStand } from "../../test/settings/settings-stand.types.ts";

/** The options of the page a test draws: the stand-ins the page reads from, and whether to wait for the settings. */
export type PageOptions = Readonly<{ stand?: Stand; state?: SettingsStand; ready?: boolean }>;
