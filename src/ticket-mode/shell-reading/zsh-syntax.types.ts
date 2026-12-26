/** A zsh-only form: what it is called, how it is found in the text it is looked for in, and what to write instead. */
export type ZshForm = { name: string; pattern: RegExp; instead: string };

/** A heredoc whose marker is read: its delimiter, whether it is quoted, and whether its body's tabs are stripped. */
export type ZshHeredoc = { delimiter: string; quoted: boolean; tabs: boolean };

/** What reads the text at the cursor: a quoted string, something skipped or a substitution. */
export type ZshReadAt = () => void;

/** The command as read: what is syntax, and what is expanded. */
export type ZshReading = { code: string; expanded: string };
