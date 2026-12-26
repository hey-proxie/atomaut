import type { SettingsSection } from "./routes.types.ts";

/** The props of one link of the Settings sub-nav: its section, its words, and whether it is the current one. */
export type SettingsLinkProps = Readonly<{ id: SettingsSection; label: string; current: boolean }>;
