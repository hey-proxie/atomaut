/** What onboard's offer of the interview is about: the host file's clones, and the profile the run was given. */
export type OfferedRepositories = Readonly<{ clones: Readonly<Record<string, string>>; profile: string | undefined }>;

/** One clone of the host file: its name and its path. */
export type Clone = readonly [string, string];

/** A yes or no put to the person in a test, and the answer it starts as. */
export type Offer = Readonly<{ message: string; initial: boolean }>;

/** What the person in a test does with the offer: takes it or not, and stops the interview or not. */
export type InterviewChoices = Readonly<{ wanted?: boolean; cancels?: boolean; fails?: boolean }>;
