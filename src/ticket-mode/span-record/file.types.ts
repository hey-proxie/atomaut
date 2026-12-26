/** Reads the text of the file at a path. */
export type TextReader = (file: string) => Promise<string>;

/** Tests one member of a list. */
export type MemberTest = (each: unknown) => boolean;
