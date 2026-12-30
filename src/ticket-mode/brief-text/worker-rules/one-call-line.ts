// @ts-check
/** What a worker is told of a call Claude Code cannot read (HEY-471): HEY-469's long heredoc and `$( ... )` in one call raised a prompt the board did not know. */
export const ONE_CALL_LINE = "**One call, one job**: do not put a long heredoc and a command with `$( ... )` in one call. Write files with the Write or Edit tool, or in a call of their own, then run the tests in another.";
