import type { SettingsPage as Section } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { Fetch } from "../api/request.types.ts";

/** The props of the Settings island: the section it draws, and the fetch a test may give it. */
export type SettingsAppProps = Readonly<{ section: Section; fetchWith?: Fetch }>;
