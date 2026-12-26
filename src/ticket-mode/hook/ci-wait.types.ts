/** Whether a `gh` command's words are a read of CI or of a pull request's state, the way its group and verb are read. */
export type CiReadTest = (words: readonly string[]) => boolean;
