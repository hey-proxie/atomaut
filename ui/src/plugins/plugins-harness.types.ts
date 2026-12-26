import type { Stand } from "../../test/fixtures.types.ts";
import type { PluginsStand } from "../../test/plugins/plugins-stand.types.ts";
import type { SettingsStand } from "../../test/settings/settings-stand.types.ts";
/** The stand-ins the Plugins page is drawn over: the instance, its plugins, its settings, and whether to wait for the read. */
export type PageOptions = Readonly<{ stand?: Stand; plugins?: PluginsStand; settings?: SettingsStand; ready?: boolean }>;

/** One request the page made to the stand-in fetch: its method, its path and its body, when it has one. */
export type RecordedRequest = { method: string; path: string; body?: unknown };

/** The requests a stand-in fetch recorded, in the order the page made them. */
export type RequestRecord = { requests: readonly RecordedRequest[] };
