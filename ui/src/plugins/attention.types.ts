import type { PluginsStand } from "../../test/plugins/plugins-stand.types.ts";
import type { Stand } from "../../test/fixtures.types.ts";
/** The options of the Settings sub-nav a test draws: the instance, its plugins, and whether the shared read wraps it. */
export type SubNavOptions = Readonly<{ stand?: Stand; plugins?: PluginsStand; shared?: boolean }>;
