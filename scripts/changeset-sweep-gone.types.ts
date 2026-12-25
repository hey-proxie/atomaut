/** The acceptance file's text when it could be read, or the sentence saying why it could not. */
export type AcceptanceRead = { text: string } | { failure: string };

/** Whether a path listed in the acceptance file is still present in the tree. */
export type PathCheck = (path: string) => boolean;
