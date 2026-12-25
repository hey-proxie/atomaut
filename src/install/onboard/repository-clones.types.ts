import type { OnboardOptions, Session } from "./run-inputs.types.ts";
import type { Profile } from "./onboard-profile.types.ts";

/** What the clone map is read from: the command's options, the profile, the host file, and the session. */
export type ClonesInput = Readonly<{ options: OnboardOptions; profile: Profile | null; host: Record<string, unknown>; deps: Session }>;

/** What the clone organisation answer is read from: the clone map, the profile, and the host file. */
export type CloneOrganisationInput = Readonly<{ clones: Record<string, string>; profile: Profile | null; host: Record<string, unknown> }>;

/** A prompt the person may stop: it is run once, and its answer is returned. */
export type PromptAction<T> = () => Promise<T>;
