import type { SettingsView } from "../api/types.ts";
import type { usePoll } from "../api/use-poll.ts";

/** The part of the settings read that the failure draws: its state, its refusal and its refresh. */
export type SettingsReadState = Pick<ReturnType<typeof usePoll<SettingsView>>, "state" | "refusal" | "refresh">;

/** The props of the settings read's failure: the read, the instance's name, and whether settings were read before. */
export type ReadFailureProps = Readonly<{ read: SettingsReadState; name: string; hasSettings: boolean }>;

/** The props of the words the unreachable frame adds: whether the last settings are shown below. */
export type UnreachableWordsProps = Readonly<{ hasSettings: boolean }>;
