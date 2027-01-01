import type { Contract } from "../ticket-mode/plugin-settings/plugin-contract.types.ts";
import type { HouseNotes } from "./host/house-notes.types.ts";
import type { Profile } from "./onboard/onboard-profile.types.ts";
import type { PlannedBlocks } from "./onboard/provider-blocks.types.ts";
import type { OnboardOptions, Session } from "./onboard/run-inputs.types.ts";
import type { ChromiumReport } from "./programs/chromium.types.ts";
import type { ConventionsStep } from "./programs/plugin-install.types.ts";
import type { UpdateChannel } from "./service.ts";

/** What the settings of a run are made from: the options, the saved profile, the host file and the clones made. */
export type SettingsInput = Readonly<{ options: OnboardOptions; profile: Profile | null; host: Record<string, unknown>; clones: Record<string, string> }>;

/** The host file's settings a run writes, and whether a terminal is set up. */
export type SettingsResult = { next: Record<string, unknown>; terminal: boolean };

/** Everything the written settings are made from. */
export type WrittenSettingsInput = Readonly<{ host: Record<string, unknown>; clones: Record<string, string>; cloneOrganisation: true | undefined; tickets: Record<string, unknown>; planned: PlannedBlocks | null; terminal: boolean; stepped: Record<string, Record<string, unknown>>; capture: boolean; profile: Profile | null; plugin: ConventionsStep | null; contract: Contract | null; notes: HouseNotes | null }>;

/** What finishing a run is given: the options, whether a terminal is set up, the host file, and whether this run made that file. */
export type FinishOnboardInput = Readonly<{ options: OnboardOptions; terminal: boolean; host: Readonly<Record<string, unknown>>; isFirstSetUp: boolean }>;

/** The host file and settings a run writes, with the update channel and whether updates are on. */
export type HostFilesInput = Readonly<{ hostFile: string; next: Record<string, unknown>; updateChannel: UpdateChannel | undefined; autoUpdate: boolean }>;

/** What the Chromium step reports: its report and the notes it adds. */
export type ChromiumStep = { report: ChromiumReport; notes: string[] };

/** The saved profile to read, and the session it is read in. */
export type SavedProfileInput = { path: string; deps: Session };

/** The host file the test onboard writes, as far as its format number goes. */
export type WrittenHostFile = { formatVersion?: number };
