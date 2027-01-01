/** What the board answers of the findings it took (HEY-674): every id, and why they could not be marked when that failed. */
export type TakenAnswer = Readonly<{ findings?: readonly string[]; unmarked?: string }>;
