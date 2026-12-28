import type { parseTicketSettings } from "../settings/settings-parse.ts";

/** Reads the settings a test host file names, parsed. */
export type SettingsReader = () => ReturnType<typeof parseTicketSettings>;

/** A test body that gets the scratch folder it may write in. */
export type ScratchBody = (directory: string) => Promise<void>;
