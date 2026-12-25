import type { PluginsReadValue } from "./PluginsRead.types.ts";
/** The props of the badge of one read: the read the count comes from. */
export type BadgeProps = Readonly<{ read: Pick<PluginsReadValue, "state" | "data"> }>;
