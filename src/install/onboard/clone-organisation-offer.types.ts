/** The repositories a test's organisation lists, or false when it cannot be listed, and the answer to the question about the rest. */
export type MachineChoices = Readonly<{ listed?: readonly string[] | false; answer?: boolean }>;

/** A question put to the person in a test: its message, and the default it starts from. */
export type AskedQuestion = { message: string; initial?: boolean };

/** What a test's profile answers, and whether the host file then holds the setting it should. */
export type ProfileAnswer = Readonly<{ answer: boolean; written: true | undefined }>;
