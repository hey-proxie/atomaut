import type { Fetch } from "../api/request.types.ts";
/** The props of the Plugins island: a browser fetch for a test to replace, if one is given. */
export type PluginsAppProps = Readonly<{ fetchWith?: Fetch }>;
